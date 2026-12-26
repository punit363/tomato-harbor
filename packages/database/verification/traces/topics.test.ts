import assert from "node:assert/strict";
import { fixture, verify } from "./observability.fixtures.js";

verify(
  "topic decision metadata survives persistence/replay and never requires matched content",
  async (t) => {
    const f = await fixture();
    const event = f.event({
      topicsVersion: "literal-v1",
      topicsRevision: 3,
      topicsStatus: "blocked",
      status: "error",
      httpStatus: 403,
    });

    t.after(() => f.cleanup());

    assert.equal(await f.traces.persist(event), "inserted");
    assert.equal(await f.traces.persist(event), "duplicate");
    assert.deepEqual((await f.store.timeline(event.requestId))?.events, [
      event,
    ]);
  },
);

verify(
  "PostgreSQL rejects raw matched phrases and invalid topic decision metadata",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    for (const invalid of [
      { topicsStatus: "private customer phrase" },
      { topicsStatus: null },
      { topicsRevision: -1 },
      { topicsRevision: 1.5 },
      { topicsRevision: 2147483648 },
      { topicsRevision: "1" },
      { topicsVersion: "private phrase" },
      { topicsVersion: null },
      { matchedPhrase: "private customer phrase" },
    ]) {
      const event = { ...f.event(), ...invalid };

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
  },
);
