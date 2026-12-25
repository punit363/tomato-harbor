import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { RedisClient } from "bun";
import { createRedisCircuitStore } from "../src/breaker/redis-circuit.store.js";
import { createCircuitRedis } from "../src/breaker/redis-client.js";

const url = process.env.REDIS_COMPONENT_TEST_URL;

// Isolated store checks: no HTTP gateway, database or real provider participates.
const verify = url ? test : test.skip;
const fixture = async () => {
  const redis = new RedisClient(url!, {
    connectionTimeout: 1000,
    maxRetries: 0,
  });
  const key = `tomato:breaker:verification:${randomUUID()}`;

  await redis.connect();

  const store = createRedisCircuitStore(redis);
  const open = async () => {
    for (let index = 0; index < 3; index += 1) {
      const permit = await store.acquire(key);

      assert.ok(permit);
      await store.settle(key, permit, "failure");
    }
  };
  const expire = async () => {
    await redis.send("HSET", [key, "until", "0"]);
  };
  const cleanup = async () => {
    await redis.del(key);
    redis.close();
  };

  return { redis, store, key, open, expire, cleanup };
};

verify(
  "Redis opens after three failures and enforces the 30-second cooldown",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    await f.open();

    assert.equal(await f.store.acquire(f.key), undefined);
    assert.equal(await f.redis.hget(f.key, "state"), "open");

    const remaining = Number(await f.redis.hget(f.key, "until")) - Date.now();

    assert.ok(remaining > 25000 && remaining <= 31000);
  },
);

verify(
  "successful request resets consecutive failures and neutral outcomes do not increment",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    for (const outcome of [
      "failure",
      "failure",
      "neutral",
      "success",
      "failure",
      "failure",
    ] as const) {
      const permit = await f.store.acquire(f.key);

      assert.ok(permit);
      await f.store.settle(f.key, permit, outcome);
    }

    assert.ok(await f.store.acquire(f.key));
    assert.equal(await f.redis.hget(f.key, "failures"), "2");
  },
);

verify(
  "two independent clients admit exactly one concurrent recovery probe",
  async (t) => {
    const f = await fixture();
    const second = new RedisClient(url!);

    await second.connect();
    t.after(async () => {
      second.close();
      await f.cleanup();
    });
    await f.open();
    await f.expire();

    const otherStore = createRedisCircuitStore(second);
    const permits = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        (index % 2 ? f.store : otherStore).acquire(f.key),
      ),
    );

    assert.equal(permits.filter(Boolean).length, 1);

    const probe = permits.find(Boolean)!;

    assert.ok(probe.probe);
    assert.equal(await f.redis.hget(f.key, "state"), "half_open");

    await otherStore.settle(f.key, probe, "success");

    assert.equal(await f.redis.hget(f.key, "state"), "closed");
    assert.ok(await f.store.acquire(f.key));
  },
);

verify("failed or cancelled probes reopen with cooldown", async (t) => {
  const f = await fixture();

  t.after(() => f.cleanup());
  await f.open();

  for (const outcome of ["failure", "neutral"] as const) {
    await f.expire();

    const probe = await f.store.acquire(f.key);

    assert.ok(probe?.probe);
    await f.store.settle(f.key, probe, outcome);

    assert.equal(await f.redis.hget(f.key, "state"), "open");
    assert.equal(await f.store.acquire(f.key), undefined);
  }
});

verify(
  "old in-flight results cannot close a newer circuit generation",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    const stale = await f.store.acquire(f.key);

    assert.ok(stale);
    await f.open();
    await f.store.settle(f.key, stale, "success");

    assert.equal(await f.redis.hget(f.key, "state"), "open");

    await f.expire();

    const probe = await f.store.acquire(f.key);

    assert.ok(probe);
    await f.store.settle(f.key, probe, "success");
    await f.store.settle(f.key, stale, "failure");

    assert.equal(await f.redis.hget(f.key, "state"), "closed");
    assert.equal(await f.redis.hget(f.key, "failures"), "0");
  },
);

verify(
  "expired probe lease can be reclaimed while stale probe results are fenced",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());
    await f.open();
    await f.expire();

    const first = await f.store.acquire(f.key);

    assert.ok(first?.probe);
    await f.expire();

    const second = await f.store.acquire(f.key);

    assert.ok(second?.probe);
    assert.notEqual(first.probe, second.probe);

    await f.store.settle(f.key, first, "success");

    assert.equal(await f.redis.hget(f.key, "state"), "half_open");
    assert.equal(await f.redis.hget(f.key, "probe"), second.probe);

    await f.store.settle(f.key, second, "success");

    assert.equal(await f.redis.hget(f.key, "state"), "closed");
  },
);

verify(
  "production Bun client connects concurrently, sanitizes failures and closes",
  async () => {
    const client = createCircuitRedis(url!);

    try {
      assert.deepEqual(
        await Promise.all([client.send("PING", []), client.send("PING", [])]),
        ["PONG", "PONG"],
      );
    } finally {
      client.close();
    }

    await assert.rejects(client.send("PING", []), /closed/);
  },
);
