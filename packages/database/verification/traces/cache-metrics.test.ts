import assert from "node:assert/strict";
import { fixture, verify } from "./observability.fixtures.js";

verify(
  "cache analytics persist, deduplicate, isolate teams and keep estimates separate from confirmed spend",
  async (t) => {
    const f = await fixture();
    const hit = f.event({
      cacheExact: "hit",
      cacheSemantic: "bypass",
      cacheLookupMs: 2,
      cacheEstimateMethod: "utf8_output_div4_v1",
      cacheGrossOutputNanorupees: "100",
    });

    t.after(() => f.cleanup());

    await f.traces.persist(hit);
    await f.traces.persist(hit);
    await f.traces.persist(
      f.event({
        requestId: hit.requestId,
        occurredAt: "2001-01-01T13:00:00Z",
        cacheExact: "hit",
        cacheSemantic: "bypass",
        cacheLookupMs: 3,
        cacheGrossOutputNanorupees: "150",
      }),
    );
    await f.traces.persist(
      f.event({
        cacheExact: "miss",
        cacheSemantic: "hit",
        cacheLookupMs: 10,
        cacheEmbeddingAttempts: 1,
        cacheGrossOutputNanorupees: "200",
      }),
    );
    await f.traces.persist(
      f.event({
        cacheExact: "unavailable",
        cacheSemantic: "miss",
        cacheLookupMs: 5,
        cacheEmbeddingAttempts: 1,
      }),
    );
    await f.traces.persist(
      f.event({
        teamId: f.otherTeamId,
        cacheExact: "hit",
        cacheGrossOutputNanorupees: "999",
      }),
    );
    await f.traces.persist(f.event()); // Legacy events do not become misses.

    const summary = await f.store.summary(f.window);
    const exact = summary.cache!.stages.find((row) => row.stage === "exact")!;
    const semantic = summary.cache!.stages.find(
      (row) => row.stage === "semantic",
    )!;

    assert.equal(exact.hits, "1");
    assert.equal(exact.misses, "1");
    assert.equal(exact.unavailable, "1");
    assert.equal(exact.hitRate, 0.5);
    assert.equal(semantic.hitRate, 0.5);
    assert.equal(summary.cache!.totals.estimatedGrossOutputNanorupees, "350");
    assert.equal(summary.cache!.totals.embeddingAttempts, "2");
    assert.equal(summary.confirmedSpend.nanorupees, "0");
    assert.equal(
      (await f.store.timeline(hit.requestId))?.events[0]?.cacheExact,
      "hit",
    );
  },
);

verify(
  "PostgreSQL rejects invalid cache telemetry independently",
  async (t) => {
    const f = await fixture();
    const event = f.event();

    t.after(() => f.cleanup());

    await f.traces.persist(event);

    for (const bad of [
      { cacheExact: "private" },
      { cacheLookupMs: -1 },
      { cacheEmbeddingAttempts: 2 },
      { cacheGrossOutputNanorupees: "-1" },
    ]) {
      const value = JSON.stringify({ ...event, ...bad });

      await assert.rejects(
        f.database.db
          .$executeRaw`UPDATE trace_records SET event = ${value}::jsonb WHERE event_id = ${event.eventId}::uuid`,
      );
    }
  },
);
