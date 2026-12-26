import assert from "node:assert/strict";
import { fixture, verify } from "./observability.fixtures.js";

verify(
  "schema outcome metadata persists and replays without retaining schemas or output",
  async (t) => {
    const f = await fixture();
    const event = f.event({
      schemaValidatorVersion: "ajv8-draft7-v1",
      schemaValidation: "invalid_output",
      status: "error",
      httpStatus: 502,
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
  "PostgreSQL rejects raw schema/output diagnostics and invalid validation statuses",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    for (const invalid of [
      { schemaValidation: null },
      { schemaValidation: "private-output" },
      { schemaValidatorVersion: null },
      { schemaValidatorVersion: "unknown" },
      { schemaErrors: ["private-output"] },
      { output: "private-output" },
      { schema: { private: true } },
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
