import assert from "node:assert/strict";
import { fixture, verify } from "./observability.fixtures.js";

verify(
  "repair purpose and bounded outcome metadata persist beside old trace records",
  async (t) => {
    const f = await fixture();
    const request = f.event({
      schemaRepairVersion: "single-v1",
      schemaRepairStatus: "succeeded",
      schemaRepairDurationMs: 12.5,
    });
    const attempt = f.event({
      kind: "attempt",
      attemptPurpose: "schema_repair",
      provider: "gemini",
      ordinal: 2,
    });

    t.after(() => f.cleanup());

    assert.equal(await f.traces.persist(request), "inserted");
    assert.equal(await f.traces.persist(request), "duplicate");
    assert.equal(await f.traces.persist(attempt), "inserted");
    assert.deepEqual((await f.store.timeline(request.requestId))?.events, [
      request,
    ]);
    assert.deepEqual((await f.store.timeline(attempt.requestId))?.events, [
      attempt,
    ]);
  },
);

verify(
  "repair trace constraints reject raw content, unknown outcomes and unbounded durations",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    for (const invalid of [
      { attemptPurpose: "private-answer" },
      { attemptPurpose: null },
      { schemaRepairVersion: "private-answer" },
      { schemaRepairVersion: null },
      { schemaRepairStatus: "private-answer" },
      { schemaRepairStatus: null },
      { schemaRepairDurationMs: -1 },
      { schemaRepairDurationMs: 300001 },
      { schemaRepairDurationMs: "1" },
      { schemaRepairDurationMs: null },
      { invalidAnswer: "private-answer" },
      { validationErrors: ["private-answer"] },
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
