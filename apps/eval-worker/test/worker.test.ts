import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createEvaluationWorker } from "../src/worker.js";
import type { EvaluationStream } from "../src/redis/stream.js";
import { readEvaluationConfig } from "../src/config.js";

const fixture = () => {
  const id = randomUUID();
  const published: string[] = [];
  const acknowledged: string[] = [];
  const store: Parameters<typeof createEvaluationWorker>[0] = {
    dispatchable: async () => [{ id }],
    notified: async () => {},
    claim: async () => undefined,
    heartbeat: async () => false,
    nextCase: async () => undefined,
    record: async () => false,
    finish: async () => false,
    fail: async () => {},
    abandon: async () => {},
  };
  const stream: EvaluationStream = {
    initialize: async () => {},
    enqueue: async (runId) => {
      published.push(runId);
    },

    reclaim: async () => ({ cursor: "0-0", messages: [], deleted: 0 }),
    read: async () => [{ id: "1-0", fields: ["runId", id] }],
    acknowledge: async (messageId) => {
      acknowledged.push(messageId);
    },
  };

  return { id, store, stream, published, acknowledged };
};

test("durable dispatch retries after broker failure and ACK follows successful run handling", async () => {
  const f = fixture();
  const worker = createEvaluationWorker(
    f.store,
    f.stream,
    { origin: "https://gateway.example.test", concurrency: 1 },
    async (id) => {
      assert.equal(id, f.id);
    },
  );

  f.stream.enqueue = async () => {
    throw new Error("Redis unavailable");
  };

  await assert.rejects(worker.tick(new AbortController().signal));

  assert.deepEqual(f.acknowledged, []);

  f.stream.enqueue = async (id) => {
    f.published.push(id);
  };

  await worker.tick(new AbortController().signal);

  assert.deepEqual(f.published, [f.id]);
  assert.deepEqual(f.acknowledged, ["1-0"]);
});

test("processing failures remain pending; malformed queue payloads cannot execute work", async () => {
  const f = fixture();
  let calls = 0;
  const worker = createEvaluationWorker(
    f.store,
    f.stream,
    { origin: "https://gateway.example.test", concurrency: 1 },
    async () => {
      calls += 1;
      throw new Error("Database unavailable");
    },
  );

  await assert.rejects(worker.tick(new AbortController().signal));

  assert.deepEqual(f.acknowledged, []);

  f.stream.read = async () => [
    { id: "2-0", fields: ["runId", "private malformed payload"] },
  ];

  await worker.tick(new AbortController().signal);

  assert.equal(calls, 1);
  assert.deepEqual(f.acknowledged, ["2-0"]);
});

test("worker config rejects credential-bearing origins and excessive concurrency without exposing values", () => {
  for (const env of [
    {},
    {
      DATABASE_URL: "postgresql://synthetic@localhost/db",
      REDIS_URL: "redis://localhost",
      EVAL_GATEWAY_ORIGIN: "https://private:secret@example.test",
    },
    {
      DATABASE_URL: "postgresql://synthetic@localhost/db",
      REDIS_URL: "redis://localhost",
      EVAL_GATEWAY_ORIGIN: "https://gateway.example.test",
      EVAL_CONCURRENCY: "20",
    },
  ]) {
    assert.throws(() => readEvaluationConfig(env), {
      message: "Evaluation worker configuration is invalid",
    });
  }
});

test("malformed dependency URLs always produce the sanitized configuration error", () => {
  const valid = {
    DATABASE_URL: "postgresql://synthetic@localhost/db",
    REDIS_URL: "redis://localhost",
    EVAL_GATEWAY_ORIGIN: "https://gateway.example.test",
  };

  for (const field of ["DATABASE_URL", "REDIS_URL", "EVAL_GATEWAY_ORIGIN"]) {
    assert.throws(
      () =>
        readEvaluationConfig({
          ...valid,
          [field]: "malformed private connection value",
        }),
      { message: "Evaluation worker configuration is invalid" },
    );
  }
});

test("request spacing is configurable within bounded operator limits", () => {
  const env = {
    DATABASE_URL: "postgresql://synthetic@localhost/db",
    REDIS_URL: "redis://localhost",
    EVAL_GATEWAY_ORIGIN: "https://gateway.example.test",
  };

  assert.equal(readEvaluationConfig(env).EVAL_REQUEST_INTERVAL_MS, 2100);
  assert.equal(
    readEvaluationConfig({ ...env, EVAL_REQUEST_INTERVAL_MS: "13000" })
      .EVAL_REQUEST_INTERVAL_MS,
    13000,
  );
  assert.throws(
    () => readEvaluationConfig({ ...env, EVAL_REQUEST_INTERVAL_MS: "10" }),
    { message: "Evaluation worker configuration is invalid" },
  );
});
