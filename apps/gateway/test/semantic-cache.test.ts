import assert from "node:assert/strict";
import { test } from "node:test";
import type { TraceEvent } from "../src/tracing/trace.events.js";
import { completion, fakeProvider } from "./chat.fixtures.js";
import { faq, exactFixture } from "./exact-cache.fixtures.js";
import { liveBudgetStore } from "./live-budget.fixtures.js";
import {
  semanticFixture,
  paraphrase,
  fakeSemantic,
  vector,
} from "./semantic-cache.fixtures.js";

test("exact lookup precedes embeddings and a safe paraphrase reuses an answer without another chat charge", async (t) => {
  const budget = liveBudgetStore();
  const events: TraceEvent[] = [];
  let calls = 0;
  const f = semanticFixture({
    budget: budget.store,
    events,
    providers: [
      fakeProvider({
        complete: async () => {
          calls += 1;
          return completion;
        },
      }),
    ],
  });

  t.after(() => f.client.close());

  const first = await f.ask();
  const spent = budget.spentMoney();
  const exact = await f.ask();
  const hit = await f.ask(paraphrase);

  assert.equal(first.headers["x-tomato-semantic-cache"], "MISS");
  assert.equal(exact.headers["x-tomato-cache"], "HIT");
  assert.equal(hit.headers["x-tomato-cache"], "SEMANTIC_HIT");
  assert.equal(hit.headers["x-tomato-semantic-cache"], "HIT");
  assert.equal(hit.json().choices[0].message.content, "Hello");
  assert.equal(hit.json().usage.total_tokens, 0);
  assert.equal(hit.headers["x-tomato-provider"], undefined);
  assert.equal(calls, 1);
  assert.equal(budget.records.size, 1);
  assert.equal(budget.spentMoney(), spent);
  assert.equal(f.semantic.embedded.length, 2);
  assert.equal(f.semantic.writes.length, 1);
  assert.equal(events.filter((event) => event.kind === "attempt").length, 1);
  assert.equal(events.at(-1)?.routeAttempts, 0);
  assert.equal(f.cache.values.size, 1); // No semantic-to-exact promotion extends the answer lifetime.
});

test("semantic context excludes question bytes but keeps team/options/model isolation", async (t) => {
  const shared = fakeSemantic();
  const first = exactFixture({ semantic: shared });
  const second = exactFixture({
    semantic: shared,
    teamId: "12345678-1234-4234-8234-123456789abc",
  });

  t.after(() => Promise.all([first.client.close(), second.client.close()]));

  await first.ask();

  assert.equal(
    (await first.ask(paraphrase)).headers["x-tomato-cache"],
    "SEMANTIC_HIT",
  );
  assert.equal(
    (await second.ask(paraphrase)).headers["x-tomato-semantic-cache"],
    "MISS",
  );
  assert.equal(
    (await first.ask({ ...paraphrase, temperature: 0 })).headers[
      "x-tomato-semantic-cache"
    ],
    "MISS",
  );
  assert.equal(
    (await first.ask({ ...paraphrase, max_completion_tokens: 100 })).headers[
      "x-tomato-semantic-cache"
    ],
    "MISS",
  );
  assert.equal(
    (await first.ask({ ...paraphrase, model: "openai-model" })).headers[
      "x-tomato-semantic-cache"
    ],
    "MISS",
  );
  assert.equal(shared.queries[0]?.contextHash, shared.queries[1]?.contextHash);
  assert.notEqual(
    shared.queries[0]?.contextHash,
    shared.queries[2]?.contextHash,
  );
});

test("a high similarity score cannot cross FAQ intents", async (t) => {
  const f = semanticFixture();

  t.after(() => f.client.close());

  await f.ask();

  const response = await f.ask({
    ...faq,
    messages: [{ role: "user", content: "What is the refund policy?" }],
  });

  assert.equal(response.headers["x-tomato-semantic-cache"], "MISS");
  assert.equal(f.semantic.writes.length, 2);
});

test("below-threshold and expired answers are not reused", async (t) => {
  const f = semanticFixture();

  t.after(() => f.client.close());

  await f.ask();

  f.semantic.embeddings.embed = async () => ({
    profileId: f.semantic.embeddings.profile.id,
    vector: vector(0.93, Math.sqrt(1 - 0.93 ** 2)),
    countedInputTokens: 8,
    durationMs: 1,
  });

  assert.equal(
    (await f.ask(paraphrase)).headers["x-tomato-semantic-cache"],
    "MISS",
  );

  for (const row of f.semantic.rows.values()) {
    row.createdAt = new Date(Date.now() - 7200000);
    row.expiresAt = new Date(Date.now() - 3600000);
  }

  const alternate = {
    ...faq,
    messages: [{ role: "user", content: "How long do refunds take?" }],
  };

  assert.equal(
    (await f.ask(alternate)).headers["x-tomato-semantic-cache"],
    "MISS",
  );
});
