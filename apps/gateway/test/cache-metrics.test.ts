import assert from "node:assert/strict";
import { test } from "node:test";
import { traceEventSchema, type TraceEvent } from "@tomato/contracts";
import { semanticFixture, paraphrase } from "./semantic-cache.fixtures.js";
import { exactFixture } from "./exact-cache.fixtures.js";

test("terminal cache traces distinguish exact/semantic outcomes, latency and gross estimates without ledger usage", async (t) => {
  const events: TraceEvent[] = [];
  const f = semanticFixture({ events });

  t.after(() => f.client.close());

  await f.ask();
  await f.ask();
  await f.ask(paraphrase);

  const requests = events.filter((event) => event.kind === "request");

  assert.equal(requests[0]?.cacheExact, "miss");
  assert.equal(requests[0]?.cacheSemantic, "miss");
  assert.equal(requests[1]?.cacheExact, "hit");
  assert.equal(requests[1]?.cacheSemantic, "bypass");
  assert.equal(requests[2]?.cacheSemantic, "hit");
  assert.equal(requests[0]?.cacheEmbeddingAttempts, 1);
  assert.equal(requests[1]?.cacheEmbeddingAttempts, undefined);
  assert.equal(requests[2]?.cacheEmbeddingAttempts, 1);
  assert.equal(requests[1]?.cacheEstimateMethod, "utf8_output_div4_v1");
  assert.ok(BigInt(requests[1]!.cacheGrossOutputNanorupees!) > 0n);
  assert.equal(requests[0]?.cacheGrossOutputNanorupees, undefined);
  assert.equal(requests[1]?.totalNanorupees, undefined);
  assert.ok(
    requests.every((event) => traceEventSchema.safeParse(event).success),
  );
  assert.ok(requests.every((event) => event.cacheLookupMs! >= 0));
});

test("bypass and unavailable observations expose no request content", async (t) => {
  const events: TraceEvent[] = [];
  const f = exactFixture({
    events,
    cache: {
      get: async () => {
        throw new Error("secret");
      },
      put: async () => {},
    },
  });

  t.after(() => f.client.close());

  await f.ask();
  await f.ask({
    model: "auto",
    messages: [{ role: "user", content: "Private order 193" }],
  });

  const requests = events.filter((event) => event.kind === "request");

  assert.equal(requests[0]?.cacheExact, "unavailable");
  assert.equal(requests[1]?.cacheExact, "bypass");
  assert.equal(JSON.stringify(events).includes("Private order"), false);
  assert.equal(JSON.stringify(events).includes("secret"), false);
});

test("trace cache fields reject unbounded values and arbitrary content", () => {
  const base = {
    schemaVersion: 1,
    eventId: "12345678-1234-4234-8234-123456789abc",
    requestId: "12345678-1234-4234-8234-123456789abc",
    occurredAt: "2001-01-01T00:00:00Z",
    kind: "request",
  };

  for (const fields of [
    { cacheExact: "raw secret" },
    { cacheLookupMs: -1 },
    { cacheLookupMs: Number.POSITIVE_INFINITY },
    { cacheEmbeddingAttempts: 2 },
    { cacheGrossOutputNanorupees: "-1" },
    { cacheEstimateMethod: "net_realized" },
  ]) {
    assert.equal(
      traceEventSchema.safeParse({ ...base, ...fields }).success,
      false,
    );
  }
});
