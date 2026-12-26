import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { test } from "node:test";
import { createDatabase, createTraceStore } from "../../src/index.js";
import type { TraceEvent } from "@tomato/contracts";

const url = process.env.TRACE_COMPONENT_TEST_URL;
const verify = url ? test : test.skip;
const fixture = async () => {
  const first = createDatabase(url!);
  const second = createDatabase(url!);
  const requestId = randomUUID();
  const stream = `verification:${randomUUID()}`;
  const event: TraceEvent = {
    schemaVersion: 1,
    eventId: randomUUID(),
    requestId,
    occurredAt: new Date().toISOString(),
    kind: "request",
    teamId: randomUUID(),
    status: "success",
    httpStatus: 200,
  };
  const store = createTraceStore(first.db);
  const other = createTraceStore(second.db);
  const cleanup = async () => {
    try {
      await first.db.traceRecord.deleteMany({ where: { requestId } });
      await first.db.traceRejection.deleteMany({ where: { stream } });
    } finally {
      await first.close();
      await second.close();
    }
  };

  return { first, second, event, requestId, stream, store, other, cleanup };
};

verify(
  "independent clients persist one event exactly once and replay survives restart",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        (index % 2 ? f.store : f.other).persist(f.event),
      ),
    );

    assert.equal(results.filter((result) => result === "inserted").length, 1);
    assert.equal(results.filter((result) => result === "duplicate").length, 7);
    assert.equal(
      await f.first.db.traceRecord.count({ where: { requestId: f.requestId } }),
      1,
    );
    assert.equal(
      await createTraceStore(f.second.db).persist(f.event),
      "duplicate",
    );

    const saved = await f.first.db.traceRecord.findUnique({
      where: { eventId: f.event.eventId },
    });

    assert.deepEqual(saved?.event, f.event);
    assert.equal(saved?.teamId, f.event.teamId!);
  },
);

verify(
  "key ordering deduplicates while conflicting reused ID never overwrites the original",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());
    await f.store.persist(f.event);

    const reordered = Object.fromEntries(
      Object.entries(f.event).reverse(),
    ) as TraceEvent;

    assert.equal(await f.other.persist(reordered), "duplicate");
    assert.equal(
      await f.other.persist({ ...f.event, httpStatus: 500 }),
      "conflict",
    );
    assert.deepEqual(
      (
        await f.first.db.traceRecord.findUnique({
          where: { eventId: f.event.eventId },
        })
      )?.event,
      f.event,
    );
  },
);

verify(
  "anonymous events persist without identity foreign keys and out-of-order children remain searchable",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    const anonymous = { ...f.event, teamId: undefined };
    const child: TraceEvent = {
      ...f.event,
      eventId: randomUUID(),
      kind: "attempt",
      attemptId: randomUUID(),
      provider: "openai",
      status: "error",
      errorCode: "provider_unavailable",
    };

    await f.store.persist(child);
    await f.store.persist(anonymous);

    const records = await f.first.db.traceRecord.findMany({
      where: { requestId: f.requestId },
    });

    assert.equal(records.length, 2);
    assert.equal(
      records.find((record) => record.eventId === f.event.eventId)?.teamId,
      null,
    );
  },
);

verify(
  "malformed input is rejected at the database service boundary without raw persistence",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    await assert.rejects(
      f.store.persist({
        ...f.event,
        prompt: "private@example.com",
      } as TraceEvent),
    );

    assert.equal(
      await f.first.db.traceRecord.count({ where: { requestId: f.requestId } }),
      0,
    );
  },
);

verify(
  "sanitized rejection records are idempotent and contain no payload text",
  async (t) => {
    const f = await fixture();
    const payloadHash = createHash("sha256")
      .update("private@example.com")
      .digest("hex");
    const rejection = {
      stream: f.stream,
      messageId: "1-0",
      payloadHash,
      reason: "invalid_event" as const,
    };

    t.after(() => f.cleanup());
    await Promise.all([f.store.reject(rejection), f.other.reject(rejection)]);

    const records = await f.first.db.traceRejection.findMany({
      where: { stream: f.stream },
    });

    assert.equal(records.length, 1);
    assert.doesNotMatch(JSON.stringify(records), /private@example/);
    assert.equal(records[0]?.payloadHash, payloadHash);
  },
);

verify(
  "database invariants reject raw fields and mismatched event identifiers",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    const record = {
      eventId: f.event.eventId,
      requestId: f.requestId,
      kind: "request",
      occurredAt: new Date(),
      fingerprint: "a".repeat(64),
    };

    await assert.rejects(
      f.first.db.traceRecord.create({
        data: { ...record, event: { ...f.event, prompt: "private" } },
      }),
    );
    await assert.rejects(
      f.first.db.traceRecord.create({
        data: { ...record, event: { ...f.event, eventId: randomUUID() } },
      }),
    );
    await assert.rejects(
      f.first.db.traceRejection.create({
        data: {
          stream: f.stream,
          messageId: "1-0",
          reason: "raw private text",
          payloadHash: "a".repeat(64),
        },
      }),
    );
  },
);
