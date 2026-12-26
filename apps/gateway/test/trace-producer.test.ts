import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { createTraceProducer } from "../src/tracing/trace-producer.js";
import type { TraceEvent } from "../src/tracing/trace.events.js";

const event = (): TraceEvent => ({
  schemaVersion: 1,
  eventId: randomUUID(),
  requestId: randomUUID(),
  occurredAt: new Date().toISOString(),
  kind: "request",
  status: "success",
  httpStatus: 200,
});
const options = {
  capacity: 2,
  maxAgeMs: 30000,
  intervalMs: 60000,
  publishTimeoutMs: 20,
  stream: "tomato:test:traces",
  maxLength: 100,
};

test("emit never calls Redis; flush appends strict events with bounded stream retention", async () => {
  const calls: string[][] = [];
  const producer = createTraceProducer(
    {
      send: async (command, args) => {
        assert.equal(command, "XADD");
        calls.push(args);
        return "1-0";
      },
    },
    options,
  );
  const input = event();

  producer.emit(input);
  input.status = "error";

  assert.equal(calls.length, 0);
  assert.equal(producer.snapshot().queued, 1);

  await producer.flush();

  assert.deepEqual(calls[0]?.slice(0, 6), [
    options.stream,
    "MAXLEN",
    "~",
    "100",
    "*",
    "event",
  ]);
  assert.equal(JSON.parse(calls[0]![6]!).status, "success");
  assert.equal(producer.snapshot().published, 1);
  assert.equal(producer.snapshot().queued, 0);

  producer.close();
});

test("overflow retains only capacity and producer failures preserve original event IDs", async () => {
  let fail = true;
  const payloads: string[] = [];
  const producer = createTraceProducer(
    {
      send: async (_command, args) => {
        payloads.push(args[6]!);
        if (fail) throw new Error("redis://private:secret@host");
        return "1-0";
      },
    },
    options,
  );

  producer.emit(event());
  producer.emit(event());
  producer.emit(event());
  await producer.flush();

  assert.equal(producer.snapshot().queued, 2);
  assert.equal(producer.snapshot().overflow, 1);
  assert.equal(producer.snapshot().publishFailures, 1);

  fail = false;
  await producer.flush();

  assert.equal(
    JSON.parse(payloads[0]!).eventId,
    JSON.parse(payloads[1]!).eventId,
  );
  assert.equal(producer.snapshot().published, 2);
  assert.equal(producer.snapshot().queued, 0);
  assert.doesNotMatch(JSON.stringify(producer.snapshot()), /private|secret/);

  producer.close();
});

test("outage wait is bounded; concurrent flush calls share one publisher", async () => {
  let sends = 0;
  const producer = createTraceProducer(
    {
      send: async () => {
        sends += 1;
        return new Promise(() => undefined);
      },
    },
    options,
  );

  producer.emit(event());
  await Promise.all([producer.flush(), producer.flush(), producer.flush()]);

  assert.equal(sends, 1);
  assert.equal(producer.snapshot().queued, 1);
  assert.equal(producer.snapshot().publishFailures, 1);

  producer.close();
});

test("aged events expire during an outage and shutdown records buffered losses", async () => {
  const producer = createTraceProducer(undefined, { ...options, maxAgeMs: 5 });

  producer.emit(event());
  await sleep(10);
  await producer.flush();

  assert.equal(producer.snapshot().expired, 1);
  assert.equal(producer.snapshot().queued, 0);

  producer.emit(event());
  producer.close();
  producer.close();
  producer.emit(event());

  assert.equal(producer.snapshot().shutdownDropped, 1);
  assert.equal(producer.snapshot().rejectedAfterClose, 1);
  assert.equal(producer.snapshot().queued, 0);
});

test("privacy contract rejects unexpected fields, invalid codes and oversized metadata", () => {
  const producer = createTraceProducer(undefined, options);

  for (const input of [
    { ...event(), prompt: "phone 9876543210 test@example.com" },
    { ...event(), errorCode: "private provider message" },
    { ...event(), modelHash: "test@example.com" },
    { ...event(), teamId: "x".repeat(101) },
  ])
    producer.emit(input as TraceEvent);

  assert.equal(producer.snapshot().invalid, 4);
  assert.equal(producer.snapshot().accepted, 0);
  assert.equal(producer.snapshot().queued, 0);

  producer.close();
});

test("periodic background delivery works and closing during a send cannot corrupt counters", async () => {
  let resolve: (value: unknown) => void = () => undefined;
  const producer = createTraceProducer(
    {
      send: () =>
        new Promise((done) => {
          resolve = done;
        }),
    },
    { ...options, intervalMs: 5, publishTimeoutMs: 100 },
  );

  producer.emit(event());
  await sleep(10);
  producer.close();
  resolve("1-0");
  await producer.flush();

  assert.equal(producer.snapshot().shutdownDropped, 1);
  assert.equal(producer.snapshot().published, 0);
  assert.equal(producer.snapshot().queued, 0);
});
