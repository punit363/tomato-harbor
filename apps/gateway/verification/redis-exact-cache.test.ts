import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { RedisClient } from "bun";
import { createRedisExactCache } from "../src/cache/redis-exact-cache.store.js";

const url = process.env.REDIS_COMPONENT_TEST_URL;
const verify = url ? test : test.skip;

const fixture = async () => {
  const first = new RedisClient(url!);
  const second = new RedisClient(url!);

  await Promise.all([first.connect(), second.connect()]);

  const keys = Array.from(
    { length: 2 },
    () => `cache:exact:v1:${randomBytes(32).toString("hex")}`,
  );
  const store = createRedisExactCache(first);
  const other = createRedisExactCache(second);
  const cleanup = async () => {
    try {
      await first.send("DEL", keys);
    } finally {
      first.close();
      second.close();
    }
  };

  return { first, second, store, other, keys, cleanup };
};

verify(
  "independent Redis clients share exact entries with bounded real expiration",
  async (t) => {
    const f = await fixture();
    const key = f.keys[0]!;
    const value = { model: "fixture-model", content: "Several business days." };

    t.after(() => f.cleanup());

    assert.equal(await f.other.get(key), null);

    await f.store.put(key, value);

    assert.deepEqual(await f.other.get(key), value);

    const ttl = Number(await f.second.send("PTTL", [key]));

    assert.ok(ttl > 3500000 && ttl <= 3600000);
    assert.equal(await f.other.get(f.keys[1]!), null);

    // Accelerate only this disposable key, never the production expiration setting.
    await f.first.send("PEXPIRE", [key, "10"]);
    await sleep(40);

    assert.equal(await f.other.get(key), null);
  },
);

verify(
  "corrupt, wrong-scope and oversized Redis payloads never become hits",
  async (t) => {
    const f = await fixture();
    const key = f.keys[0]!;

    t.after(() => f.cleanup());

    await f.store.put(key, { model: "fixture-model", content: "Safe answer" });

    const raw = await f.first.send("GET", [key]);

    await f.first.send("SET", [f.keys[1]!, String(raw), "EX", "30"]);

    assert.equal(await f.other.get(f.keys[1]!), null);

    for (const value of [
      "invalid",
      "x".repeat(70000),
      JSON.stringify({
        version: 1,
        key,
        expiresAt: Date.now() - 1,
        model: "fixture-model",
        content: "Expired",
      }),
    ]) {
      await f.first.send("SET", [key, value, "EX", "30"]);

      assert.equal(await f.other.get(key), null);
    }
  },
);

verify(
  "a configured one-second TTL expires on Redis without refreshing on read",
  async (t) => {
    const f = await fixture();
    const key = f.keys[0]!;

    t.after(() => f.cleanup());

    await f.store.put(
      key,
      { model: "synthetic", content: "Short-lived answer" },
      1,
    );

    assert.ok(Number(await f.second.send("PTTL", [key])) <= 1000);
    assert.ok(await f.other.get(key, 1));

    await sleep(1100);

    assert.equal(await f.other.get(key, 1), null);
  },
);
