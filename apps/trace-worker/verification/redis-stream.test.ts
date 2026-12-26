import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createWorkerRedis } from "../src/redis/client.js";
import { createTraceStream } from "../src/redis/stream.js";

const url = process.env.REDIS_COMPONENT_TEST_URL;
const verify = url ? test : test.skip;
const fixture = async () => {
  const redis = createWorkerRedis(url!);
  const other = createWorkerRedis(url!);
  const name = `tomato:verification:consumer:${randomUUID()}`;
  const options = { stream: name, group: "test-group", minIdleMs: 0 };
  const first = createTraceStream(redis, "first", options);
  const second = createTraceStream(other, "second", options);
  const append = () =>
    redis.send("XADD", [name, "*", "event", '{"synthetic":true}']);
  const cleanup = async () => {
    try {
      await redis.send("DEL", [name]);
    } finally {
      redis.close();
      other.close();
    }
  };

  return { redis, other, name, options, first, second, append, cleanup };
};

verify(
  "consumer group starts at retained history and reinitialization preserves delivery position",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    const id = await f.append();

    await f.first.initialize();
    await f.first.initialize();

    const entries = await f.first.read();

    assert.equal(entries.length, 1);
    assert.equal(entries[0]?.id, id);
    assert.deepEqual(entries[0]?.fields, ["event", '{"synthetic":true}']);
    assert.deepEqual(await f.first.read(), []);
  },
);

verify(
  "another consumer recovers abandoned pending messages and ACK removes pending state",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());
    await f.first.initialize();
    await f.append();

    const delivered = await f.first.read();
    const recovered = await f.second.reclaim("0-0");

    assert.equal(recovered.messages[0]?.id, delivered[0]?.id);

    await f.second.acknowledge(delivered[0]!.id);

    assert.equal((await f.second.reclaim("0-0")).messages.length, 0);
    await f.second.acknowledge(delivered[0]!.id);
  },
);

verify("unexpired pending leases are not stolen", async (t) => {
  const f = await fixture();

  t.after(() => f.cleanup());
  await f.first.initialize();
  await f.append();
  await f.first.read();

  const recovery = createTraceStream(f.other, "third", {
    ...f.options,
    minIdleMs: 30000,
  });

  assert.deepEqual((await recovery.reclaim("0-0")).messages, []);
});

verify(
  "deleted pending messages are reported without stalling recovery",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());
    await f.first.initialize();

    const id = await f.append();

    await f.first.read();
    await f.redis.send("XDEL", [f.name, String(id)]);

    const recovered = await f.second.reclaim("0-0");

    assert.equal(recovered.deleted, 1);
    assert.deepEqual(recovered.messages, []);
  },
);

verify(
  "multiple consumers distribute new entries without duplicate initial delivery",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());
    await f.first.initialize();

    for (let index = 0; index < 40; index += 1) await f.append();

    const [left, right] = await Promise.all([f.first.read(), f.second.read()]);
    const entries = [...left, ...right];

    assert.equal(entries.length, 40);
    assert.equal(new Set(entries.map((item) => item.id)).size, 40);
    assert.ok(left.length <= 25 && right.length <= 25);
  },
);
