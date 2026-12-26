import assert from "node:assert/strict";
import { test } from "node:test";
import { completion, fakeProvider } from "./chat.fixtures.js";
import { exactFixture, faq, memoryExactCache } from "./exact-cache.fixtures.js";
import type { TraceEvent } from "../src/tracing/trace.events.js";
import { liveBudgetStore } from "./live-budget.fixtures.js";
import { emptyTopicStore } from "./topic-policy.fake.js";
import OpenAI from "openai";

test("exact hits reuse text with fresh identity and zero new provider usage, reservations or attempts", async (t) => {
  const budget = liveBudgetStore();
  const events: TraceEvent[] = [];
  let calls = 0;
  const f = exactFixture({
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

  const miss = await f.ask();
  const spent = budget.spentMoney();
  const hit = await f.ask();
  const next = await f.ask();

  assert.equal(miss.statusCode, 200);
  assert.equal(miss.headers["x-tomato-cache"], "MISS");
  assert.equal(hit.headers["x-tomato-cache"], "HIT");
  assert.equal(
    hit.json().choices[0].message.content,
    completion.choices[0]!.message.content,
  );
  assert.notEqual(hit.json().id, miss.json().id);
  assert.notEqual(next.json().id, hit.json().id);
  assert.deepEqual(hit.json().usage, {
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
  });
  assert.equal(hit.headers["cache-control"], "no-store");
  assert.equal(hit.headers["x-tomato-provider"], undefined);
  assert.equal(calls, 1);
  assert.equal(budget.records.size, 1);
  assert.equal(budget.spentMoney(), spent);
  assert.equal(events.filter((event) => event.kind === "attempt").length, 1);
  assert.equal(events.filter((event) => event.kind === "request").length, 3);
  assert.equal(events.at(-1)?.routeAttempts, 0);
  assert.equal(events.at(-1)?.provider, undefined);
  assert.ok(
    [...f.cache.values.keys()].every((key) =>
      /^cache:exact:v1:[a-f0-9]{64}$/.test(key),
    ),
  );
  assert.deepEqual(
    [...f.cache.values.values()],
    [{ model: completion.model, content: "Hello" }],
  );
});

test("keys separate teams, request options and exact original question bytes", async (t) => {
  const shared = memoryExactCache();
  const first = exactFixture({ cache: shared.store });
  const second = exactFixture({
    cache: shared.store,
    teamId: "12345678-1234-4234-8234-123456789abc",
  });

  t.after(() => Promise.all([first.client.close(), second.client.close()]));

  assert.equal((await first.ask()).headers["x-tomato-cache"], "MISS");
  assert.equal((await second.ask()).headers["x-tomato-cache"], "MISS");
  assert.equal(
    (await first.ask({ ...faq, temperature: 0 })).headers["x-tomato-cache"],
    "MISS",
  );
  assert.equal(
    (await first.ask({ ...faq, max_completion_tokens: 200 })).headers[
      "x-tomato-cache"
    ],
    "MISS",
  );
  assert.equal(
    (await first.ask({ ...faq, model: "openai-model" })).headers[
      "x-tomato-cache"
    ],
    "MISS",
  );
  assert.equal(
    (
      await first.ask({
        ...faq,
        messages: [{ role: "user", content: "How long does a refund take? " }],
      })
    ).headers["x-tomato-cache"],
    "MISS",
  );
  assert.equal((await first.ask()).headers["x-tomato-cache"], "HIT");
  assert.equal(shared.values.size, 6);
});

test("current authentication and RPM checks cannot be bypassed by a warm cache", async (t) => {
  const f = exactFixture();
  const blocked = exactFixture({ cache: f.cache.store, rpm: 0 });

  t.after(() => Promise.all([f.client.close(), blocked.client.close()]));

  await f.ask();

  assert.equal((await blocked.ask()).statusCode, 429);
  assert.equal(
    (await f.ask(faq, { authorization: "Bearer invalid" })).statusCode,
    401,
  );

  f.store.authenticate = async () => undefined;

  assert.equal((await f.ask()).statusCode, 401);
  assert.equal(f.cache.reads.length, 1);
});

test("topic policy is reloaded on every request and changed/blocked policies cannot use old entries", async (t) => {
  let revision = 0;
  let blocked = false;
  const f = exactFixture({
    topics: {
      ...emptyTopicStore(),
      get: async (teamId) => ({
        teamId,
        revision,
        updatedAt: null,
        topics: blocked ? [{ id: "refunds", phrases: ["refund"] }] : [],
      }),
    },
  });

  t.after(() => f.client.close());

  assert.equal((await f.ask()).headers["x-tomato-cache"], "MISS");

  revision = 1;

  assert.equal((await f.ask()).headers["x-tomato-cache"], "MISS");

  blocked = true;
  revision = 2;

  assert.equal((await f.ask()).statusCode, 403);
  assert.equal(f.cache.reads.length, 2);
});

test("routing revision changes cannot reuse entries and policy outages still fail closed", async (t) => {
  let revision = 0;
  let unavailable = false;
  const f = exactFixture({
    routing: {
      get: async (teamId) => {
        if (unavailable) throw new Error("private-diagnostic");

        return { teamId, revision, config: null, updatedAt: null };
      },
      configure: async () => {
        throw new Error("Unused");
      },
      latencies: async () => [],
    },
  });

  t.after(() => f.client.close());

  assert.equal((await f.ask()).headers["x-tomato-cache"], "MISS");
  assert.equal((await f.ask()).headers["x-tomato-cache"], "HIT");

  revision = 1;

  assert.equal((await f.ask()).headers["x-tomato-cache"], "MISS");

  unavailable = true;

  const failed = await f.ask();

  assert.equal(failed.statusCode, 503);
  assert.equal(failed.body.includes("private-diagnostic"), false);
  assert.equal(f.cache.reads.length, 3);
});

test("hits use zero budget capacity, while an uncached request still enforces a zero allowance", async (t) => {
  const shared = memoryExactCache();
  const first = exactFixture({ cache: shared.store });
  const empty = liveBudgetStore(0n, 0n);
  const second = exactFixture({ cache: shared.store, budget: empty.store });

  t.after(() => Promise.all([first.client.close(), second.client.close()]));

  await first.ask();

  assert.equal((await second.ask()).headers["x-tomato-cache"], "HIT");
  assert.equal(empty.records.size, 0);
  assert.equal((await second.ask({ ...faq, temperature: 0 })).statusCode, 429);
  assert.equal(
    (await second.ask({ ...faq, max_completion_tokens: 9999999 })).statusCode,
    400,
  );
});

test("official OpenAI SDK consumes the cached completion shape", async (t) => {
  const f = exactFixture();

  t.after(() => f.client.close());

  const client = new OpenAI({
    apiKey: f.key,
    baseURL: `${await f.client.baseURL()}/v1`,
    maxRetries: 0,
  });

  await client.chat.completions.create(faq);

  const hit = await client.chat.completions.create(faq);

  assert.equal(hit.object, "chat.completion");
  assert.equal(hit.choices[0]?.message.content, "Hello");
  assert.equal(hit.usage?.total_tokens, 0);
  assert.match(hit.id, /^chatcmpl-cache-/);
});
