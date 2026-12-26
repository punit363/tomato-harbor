import assert from "node:assert/strict";
import type { TraceEvent } from "@tomato/contracts";
import { fixture, verify } from "./observability.fixtures.js";

verify(
  "extended attribution survives persistence, replay, search and timeline reads beside legacy events",
  async (t) => {
    const f = await fixture();
    const event = f.event({
      requestedModelHash: "a".repeat(64),
      preferredProvider: "openai",
      preferredModelHash: "b".repeat(64),
      provider: "gemini",
      modelHash: "c".repeat(64),
      responseModelHash: "d".repeat(64),
      fallback: true,
      fallbackAttempted: true,
      routeAttempts: 2,
    });
    const legacy = f.event();

    t.after(() => f.cleanup());

    assert.equal(await f.traces.persist(event), "inserted");
    assert.equal(await f.traces.persist(event), "duplicate");
    assert.equal(await f.traces.persist(legacy), "inserted");

    const timeline = await f.store.timeline(event.requestId);
    const search = await f.store.search({ ...f.window, limit: 100 });

    assert.deepEqual(timeline?.events, [event]);
    assert.ok(
      search.items.some(
        (item) =>
          item.eventId === event.eventId &&
          item.provider === "gemini" &&
          item.fallback,
      ),
    );
    assert.ok(
      search.items.some(
        (item) =>
          item.eventId === legacy.eventId &&
          item.requestedModelHash === undefined,
      ),
    );
  },
);

verify(
  "shared validation and database invariants reject raw or malformed attribution metadata",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    for (const invalid of [
      { requestedModelHash: "private@example.com" },
      { preferredProvider: "private@example.com" },
      { preferredModelHash: "raw-model" },
      { responseModelHash: "raw-model" },
      { fallback: "private" },
      { fallbackAttempted: "yes" },
      { routeAttempts: "2" },
      { routeAttempts: -1 },
      { routeAttempts: 1.5 },
      { routeAttempts: 9007199254740992 },
      { rawRequestedModel: "private@example.com" },
    ]) {
      const event = { ...f.event(), ...invalid };

      await assert.rejects(f.traces.persist(event as TraceEvent));
      await assert.rejects(
        f.database.db.traceRecord.create({
          data: {
            eventId: event.eventId,
            requestId: event.requestId,
            teamId: f.teamId,
            kind: event.kind,
            occurredAt: new Date(event.occurredAt),
            fingerprint: "a".repeat(64),
            event,
          },
        }),
      );
    }

    assert.equal(
      await f.database.db.traceRecord.count({ where: { teamId: f.teamId } }),
      0,
    );
  },
);
