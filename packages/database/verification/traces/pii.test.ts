import assert from "node:assert/strict";
import { fixture, verify } from "./observability.fixtures.js";

verify(
  "count-only PII metadata persists and remains readable alongside legacy events",
  async (t) => {
    const f = await fixture();
    const event = f.event({
      piiVersion: "patterns-v1",
      piiStatus: "redacted",
      redactions: { email: 1, phone: 2, aadhaar: 1, pan: 0 },
    });
    const rejected = f.event({
      piiVersion: "patterns-v1",
      piiStatus: "rejected",
      status: "error",
      httpStatus: 400,
    });

    t.after(() => f.cleanup());

    assert.equal(await f.traces.persist(event), "inserted");
    assert.equal(await f.traces.persist(event), "duplicate");
    await f.traces.persist(rejected);

    assert.deepEqual((await f.store.timeline(event.requestId))?.events, [
      event,
    ]);
    assert.equal(
      (await f.store.timeline(rejected.requestId))?.events[0]?.redactions,
      undefined,
    );
    assert.equal(
      (await f.store.search({ ...f.window, limit: 100 })).items.length,
      2,
    );
  },
);

verify(
  "PostgreSQL rejects raw matched values and malformed or unbounded PII metadata",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    for (const invalid of [
      {
        redactions: {
          email: "private@example.com",
          phone: 0,
          aadhaar: 0,
          pan: 0,
        },
      },
      { redactions: { email: 0, phone: 0, aadhaar: 0 } },
      { redactions: { email: -1, phone: 0, aadhaar: 0, pan: 0 } },
      { redactions: { email: 1.5, phone: 0, aadhaar: 0, pan: 0 } },
      { redactions: { email: 1000001, phone: 0, aadhaar: 0, pan: 0 } },
      {
        redactions: {
          email: 0,
          phone: 0,
          aadhaar: 0,
          pan: 0,
          matched: "private@example.com",
        },
      },
      { piiVersion: null },
      { piiStatus: null },
      { piiVersion: "private@example.com" },
      { piiStatus: "private@example.com" },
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
