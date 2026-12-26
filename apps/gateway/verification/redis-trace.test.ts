import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { RedisClient } from "bun";
import { createTraceProducer } from "../src/tracing/trace-producer.js";

const url = process.env.REDIS_COMPONENT_TEST_URL;
const verify = url ? test : test.skip;

verify(
  "trace publisher appends a versioned event to an isolated Redis stream",
  async () => {
    const client = new RedisClient(url!);
    const stream = `tomato:verification:traces:${randomUUID()}`;
    const producer = createTraceProducer(client, {
      capacity: 10,
      maxAgeMs: 30000,
      intervalMs: 60000,
      publishTimeoutMs: 500,
      stream,
      maxLength: 100,
    });
    const eventId = randomUUID();

    try {
      await client.connect();
      producer.emit({
        schemaVersion: 1,
        eventId,
        requestId: randomUUID(),
        occurredAt: new Date().toISOString(),
        kind: "request",
        status: "success",
        httpStatus: 200,
      });
      await producer.flush();

      assert.equal(producer.snapshot().published, 1);
      assert.equal(Number(await client.send("XLEN", [stream])), 1);
      assert.ok(
        JSON.stringify(
          await client.send("XRANGE", [stream, "-", "+"]),
        ).includes(eventId),
      );
    } finally {
      producer.close();
      await client.del(stream);
      client.close();
    }
  },
);
