import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  IdentityStore,
  PromptTemplateStore,
  StoredPrompt,
} from "@tomato/database";
import { buildApp } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { generateKey } from "../src/services/api-keys.service.js";
import { createHttpClient } from "./http.js";

const fixture = () => {
  const teamId = "12345678-1234-4234-8234-123456789abc";
  const otherId = "22345678-1234-4234-8234-123456789abc";
  const key = generateKey();
  const admin = "synthetic-admin-key-longer-than-thirty-two-characters";
  const rows = new Map<string, StoredPrompt>();
  const prompts: PromptTemplateStore = {
    create: async (team, input) => {
      const id = `${team}:${input.name}`;
      const old = rows.get(id);

      if (old) return old.template === input.template ? old : "conflict";

      const row = { teamId: team, ...input, createdAt: new Date() };

      rows.set(id, row);

      return row;
    },
    get: async (team, name) => rows.get(`${team}:${name}`),
    list: async (team) => ({
      items: [...rows.values()]
        .filter((row) => row.teamId === team)
        .map(({ name, createdAt }) => ({ name, createdAt })),
      next: null,
    }),
  };
  const identity = {
    authenticate: async (digest: string) =>
      digest === key.digest ? { teamId, keyId: teamId, rpm: 60 } : undefined,
  } as IdentityStore;
  const client = createHttpClient(
    buildApp(
      readConfig({ ADMIN_API_KEY: admin, LOG_LEVEL: "silent" }),
      identity,
      [],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      prompts,
    ),
  );
  const author = (template: string, team = teamId) =>
    client.request({
      url: `/api/admin/teams/${team}/prompts`,
      method: "POST",
      headers: { authorization: `Bearer ${admin}` },
      payload: { name: "refund", template },
    });
  const render = (variables: unknown, extra = {}) =>
    client.request({
      url: "/v1/prompts/refund/render",
      method: "POST",
      headers: { authorization: `Bearer ${key.apiKey}` },
      payload: { variables, ...extra },
    });

  return { client, author, render, admin, teamId, otherId, key };
};

test("admin authoring and authenticated rendering preserve tenant scope and literal inserted values", async (t) => {
  const f = fixture();

  t.after(() => f.client.close());

  assert.equal(
    (await f.author("Foreign {{issue}}", f.otherId)).statusCode,
    201,
  );
  assert.equal((await f.render({ issue: "hello" })).statusCode, 404);
  assert.equal(
    (await f.author("Issue: {{issue}}; order: {{status}}")).statusCode,
    201,
  );

  const response = await f.render({ issue: "{{status}}", status: "Delivered" });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().rendered, "Issue: {{status}}; order: Delivered");
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal((await f.render({ issue: "Missing" })).statusCode, 400);
  assert.equal(
    (
      await f.render(
        { issue: "Missing", status: "Delivered" },
        { teamId: f.otherId },
      )
    ).statusCode,
    400,
  );
  assert.equal((await f.author("Replace {{issue}}")).statusCode, 409);
});

test("unauthorized authoring, malformed syntax and extra variables fail without reflecting content", async (t) => {
  const f = fixture();

  t.after(() => f.client.close());

  const denied = await f.client.request({
    url: `/api/admin/teams/${f.teamId}/prompts`,
    method: "POST",
    headers: { authorization: `Bearer ${f.key.apiKey}` },
    payload: { name: "refund", template: "Secret {{issue}}" },
  });

  assert.equal(denied.statusCode, 401);
  assert.equal((await f.author("Private {{customer.name}}")).statusCode, 400);

  await f.author("Issue: {{issue}}");

  const bad = await f.render({ issue: "private", extra: "sensitive" });

  assert.equal(bad.statusCode, 400);
  assert.equal(bad.body.includes("sensitive"), false);
});
