import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContestTeamStore } from "@tomato/database";
import express, { Router } from "express";
import { readConfig } from "../src/config.js";
import { createContestTeamController } from "../src/controllers/contest-team.controller.js";
import { digestKey } from "../src/services/api-keys.service.js";
import { createHttpClient } from "./http.js";

test("contest enrollment preserves zero and normalizes topics before storing the key digest", async (t) => {
  const captures: Parameters<ContestTeamStore["create"]>[0][] = [];
  const config = readConfig({
    EVAL_MAX_TEAMS: "4",
    EVAL_TOTAL_BUDGET_INR: "2.5",
    EVAL_DEFAULT_TEAM_BUDGET_INR: "0.25",
  });
  const app = express();
  const router = Router();

  router.post(
    "/team",
    createContestTeamController(config, {
      create: async (input) => {
        captures.push(input);

        return captures.length <= 2;
      },
    }),
  );
  app.use(express.json(), router);

  const client = createHttpClient(app);

  t.after(() => client.close());

  const create = (payload?: unknown) =>
    client.request({ method: "POST", url: "/team", payload });
  const created = await create({
    rpm: 0,
    budget_inr: 0,
    blocked_topics: [" Gambling ", "gambling"],
  });

  assert.equal(created.statusCode, 201);
  assert.deepEqual(Object.keys(created.json()), ["api_key"]);
  assert.equal(created.headers["cache-control"], "no-store");

  const first = captures[0]!;
  const { api_key: apiKey } = created.json();

  assert.equal(first.key.rpm, 0);
  assert.equal(first.key.digest, digestKey(apiKey));
  assert.equal(first.key.prefix, apiKey.slice(0, 11));
  assert.equal(first.allocation, 0n);
  assert.equal(first.totalBudget, 2_500_000_000n);
  assert.equal(first.maxTeams, 4);
  assert.deepEqual(first.topicPolicy.topics, [
    { id: "contest-1", phrases: ["gambling"] },
  ]);

  assert.equal((await create()).statusCode, 201);
  assert.equal(captures[1]?.allocation, 250_000_000n);
  assert.equal((await create({ budget_inr: "1e4" })).statusCode, 400);
  assert.equal((await create({ blocked_topics: ["  "] })).statusCode, 400);
  assert.equal(captures.length, 2);

  const limited = await create({});

  assert.equal(limited.statusCode, 429);
  assert.deepEqual(limited.json(), {
    error: { code: "contest_enrollment_limit" },
  });
});
