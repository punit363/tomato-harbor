import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture, verify } from "./routing.fixtures.js";

verify(
  "recent successful stream attempts yield median latency without duplicates, failures, stale or future observations",
  async (t) => {
    const f = await fixture();
    const modelHash = "a".repeat(64);
    const base = {
      schemaVersion: 1 as const,
      requestId: f.requestId(),
      occurredAt: new Date(Date.now() - 5000).toISOString(),
      kind: "attempt" as const,
      teamId: f.team.id,
      provider: "openai" as const,
      modelHash,
      status: "success" as const,
    };
    const first = {
      ...base,
      eventId: randomUUID(),
      attemptId: randomUUID(),
      firstChunkMs: 10,
    };
    const changed = {
      ...base,
      eventId: randomUUID(),
      attemptId: randomUUID(),
      firstChunkMs: 1000,
    };

    t.after(() => f.cleanup());
    await f.traces.persist(first);
    await f.traces.persist(first);
    await f.traces.persist(changed);
    await f.traces.persist({
      ...changed,
      eventId: randomUUID(),
      occurredAt: new Date(Date.now() - 2000).toISOString(),
      status: "error",
    });

    for (const item of [
      {
        ...base,
        eventId: randomUUID(),
        attemptId: randomUUID(),
        firstChunkMs: 20,
      },
      {
        ...base,
        eventId: randomUUID(),
        attemptId: randomUUID(),
        firstChunkMs: 30,
        teamId: f.other.id,
      },
      {
        ...base,
        eventId: randomUUID(),
        attemptId: randomUUID(),
        firstChunkMs: 4000,
        status: "error" as const,
      },
      {
        ...base,
        eventId: randomUUID(),
        attemptId: randomUUID(),
        firstChunkMs: 4000,
        occurredAt: new Date(Date.now() - 16 * 60_000).toISOString(),
      },
      {
        ...base,
        eventId: randomUUID(),
        attemptId: randomUUID(),
        firstChunkMs: 4000,
        occurredAt: new Date(Date.now() + 60_000).toISOString(),
      },
      {
        ...base,
        eventId: randomUUID(),
        attemptId: randomUUID(),
        firstChunkMs: 4000,
        modelHash: "b".repeat(64),
      },
      {
        ...base,
        eventId: randomUUID(),
        attemptId: randomUUID(),
        durationMs: 1000,
      },
    ])
      await f.traces.persist(item);

    const result = await f.store.latencies([{ provider: "openai", modelHash }]);

    assert.deepEqual(result, [
      { provider: "openai", modelHash, samples: 3, p50Ms: 20 },
    ]);
    assert.deepEqual(
      await f.store.latencies([{ provider: "gemini", modelHash }]),
      [],
    );
    await assert.rejects(
      f.store.latencies([
        { provider: "openai", modelHash: "private@example.com" },
      ]),
    );
  },
);

verify(
  "policy decision metadata persists and malformed route metadata is rejected",
  async (t) => {
    const f = await fixture();
    const event = {
      schemaVersion: 1 as const,
      eventId: randomUUID(),
      requestId: f.requestId(),
      occurredAt: new Date().toISOString(),
      kind: "request" as const,
      routingStrategy: "cheapest" as const,
      routingRevision: 2,
      routingBasis: "price_quote" as const,
      routeHash: "a".repeat(64),
    };

    t.after(() => f.cleanup());
    await f.traces.persist(event);

    assert.deepEqual(
      (
        await f.database.db.traceRecord.findUnique({
          where: { eventId: event.eventId },
        })
      )?.event,
      event,
    );

    for (const invalid of [
      { routingStrategy: "private@example.com" },
      { routingRevision: -1 },
      { routingBasis: "pretend_fast" },
      { routeHash: "private-route" },
    ]) {
      const malformed = { ...event, ...invalid, eventId: randomUUID() };

      await assert.rejects(
        f.database.db.traceRecord.create({
          data: {
            eventId: malformed.eventId,
            requestId: malformed.requestId,
            kind: malformed.kind,
            occurredAt: new Date(malformed.occurredAt),
            fingerprint: "a".repeat(64),
            event: malformed,
          },
        }),
      );
    }
  },
);
