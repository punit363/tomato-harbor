import assert from "node:assert/strict";
import { test } from "node:test";
import { createTraceWorker, runTraceWorker } from "../src/worker.js";
import { fixture, event, message } from "./worker.fixtures.js";

test("persist precedes ACK and only committed events count as acknowledged", async () => {
  const f = fixture();
  const worker = createTraceWorker(f.stream, f.store);

  f.newMessages.push(message());
  await worker.tick();

  assert.deepEqual(f.order, ["initialize", "persist", "ack"]);
  assert.equal(f.records.size, 1);
  assert.equal(worker.snapshot().acknowledged, 1);
});

test("database failure leaves messages unacknowledged and pending recovery persists later", async () => {
  const f = fixture();
  const value = message();
  let fail = true;
  const store = {
    ...f.store,
    persist: async (input: Parameters<typeof f.store.persist>[0]) => {
      if (fail) throw new Error("postgres://private:secret@host");

      return f.store.persist(input);
    },
  };
  const worker = createTraceWorker(f.stream, store);

  f.newMessages.push(value);
  await assert.rejects(worker.tick());

  assert.equal(f.acknowledged.length, 0);
  assert.equal(f.records.size, 0);

  fail = false;
  f.pending.push(value);
  await worker.tick();

  assert.equal(f.records.size, 1);
  assert.deepEqual(f.acknowledged, [value.id]);
});

test("crash after commit before ACK replays idempotently without duplicate records", async () => {
  const f = fixture();
  const value = message();
  let fail = true;
  const stream = {
    ...f.stream,
    acknowledge: async (id: string) => {
      if (fail) throw new Error("Lost ACK response");

      await f.stream.acknowledge(id);
    },
  };

  f.newMessages.push(value);
  await assert.rejects(createTraceWorker(stream, f.store).tick());

  assert.equal(f.records.size, 1);
  assert.equal(f.acknowledged.length, 0);

  fail = false;
  f.pending.push(value);
  const restarted = createTraceWorker(stream, f.store);

  await restarted.tick();

  assert.equal(f.records.size, 1);
  assert.equal(restarted.snapshot().duplicates, 1);
  assert.equal(restarted.snapshot().acknowledged, 1);
});

test("malformed messages are isolated without persisting raw private data or blocking later events", async () => {
  const f = fixture();
  const worker = createTraceWorker(f.stream, f.store);

  f.newMessages.push(
    {
      id: "1-0",
      fields: ["event", '{"private":"9876543210 test@example.com"}'],
    },
    message(event(), "2-0"),
  );
  await worker.tick();

  assert.equal(f.rejections[0]?.reason, "invalid_event");
  assert.equal(f.records.size, 1);
  assert.deepEqual(f.acknowledged, ["1-0", "2-0"]);
  assert.match(f.rejections[0]!.payloadHash, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(
    JSON.stringify(f.rejections),
    /9876543210|test@example|private/,
  );
});

test("conflicting reused event IDs preserve the first record and record rejection metadata", async () => {
  const f = fixture();
  const input = event();

  f.newMessages.push(
    message(input, "1-0"),
    message({ ...input, httpStatus: 500 }, "2-0"),
  );
  await createTraceWorker(f.stream, f.store).tick();

  assert.equal(f.records.size, 1);
  assert.equal(f.rejections[0]?.reason, "event_id_conflict");
  assert.equal(JSON.parse(f.records.get(input.eventId)!).httpStatus, 200);
});

test("rejection persistence failure cannot ACK or discard the poison message", async () => {
  const f = fixture();

  f.newMessages.push(message({ private: true }));

  await assert.rejects(
    createTraceWorker(f.stream, {
      ...f.store,
      reject: async () => {
        throw new Error("DB down");
      },
    }).tick(),
  );

  assert.equal(f.acknowledged.length, 0);
});

test("pending scan cursor advances while each cycle also reads new work", async () => {
  const f = fixture();
  const cursors: string[] = [];
  const worker = createTraceWorker(
    {
      ...f.stream,
      reclaim: async (cursor) => {
        cursors.push(cursor);
        return {
          cursor: cursor === "0-0" ? "50-0" : "0-0",
          messages: [],
          deleted: 2,
        };
      },
    },
    f.store,
  );

  f.newMessages.push(message());
  await worker.tick();
  await worker.tick();

  assert.deepEqual(cursors, ["0-0", "50-0"]);
  assert.equal(worker.snapshot().trimmedPending, 4);
  assert.equal(f.records.size, 1);
});

test("aborted processing leaves later delivered entries unacknowledged for recovery", async () => {
  const f = fixture();
  const controller = new AbortController();
  const store = {
    ...f.store,
    persist: async (input: Parameters<typeof f.store.persist>[0]) => {
      controller.abort();
      return f.store.persist(input);
    },
  };

  f.newMessages.push(message(event(), "1-0"), message(event(), "2-0"));
  await createTraceWorker(f.stream, store).tick(controller.signal);

  assert.equal(f.records.size, 1);
  assert.deepEqual(f.acknowledged, ["1-0"]);
});

test("worker stop interrupts backoff and failures do not busy-loop", async () => {
  const f = fixture();
  const controller = new AbortController();
  let initialized = 0;
  const worker = createTraceWorker(
    {
      ...f.stream,
      initialize: async () => {
        initialized += 1;
        controller.abort();
        throw new Error("private Redis error");
      },
    },
    f.store,
  );

  await runTraceWorker(worker, controller.signal);

  assert.equal(initialized, 1);
  assert.equal(worker.snapshot().failures, 1);
});
