import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { RedisClient } from "bun";
import {
  createRedisRateLimitStore,
  rateLimitKey,
} from "../src/rate-limits/redis-rate-limit.store.js";

const url = process.env.REDIS_COMPONENT_TEST_URL;
const verify = url ? test : test.skip;

const fixture = async () => {
  const first = new RedisClient(url!);
  const second = new RedisClient(url!);

  await Promise.all([first.connect(), second.connect()]);

  const identity = {
    teamId: `verification:${randomUUID()}`,
    keyId: randomUUID(),
    rpm: 5,
  };
  const keys = [rateLimitKey(identity)];
  const store = createRedisRateLimitStore(first);
  const other = createRedisRateLimitStore(second);

  const cleanup = async () => {
    try {
      await first.send("DEL", keys);
    } finally {
      first.close();
      second.close();
    }
  };

  const now = async () => {
    const time = (await first.send("TIME", [])) as string[];

    return Number(time[0]) * 1000 + Math.floor(Number(time[1]) / 1000);
  };

  return { first, identity, keys, store, other, cleanup, now };
};

verify(
  "two Redis clients atomically admit exactly the RPM allowance under contention",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    const results = await Promise.all(
      Array.from({ length: 40 }, (_, index) =>
        (index % 2 ? f.store : f.other).consume(f.identity),
      ),
    );

    assert.equal(results.filter((result) => result.allowed).length, 5);
    assert.equal(Number(await f.first.send("ZCARD", [f.keys[0]!])), 5);

    for (const result of results.filter((item) => !item.allowed)) {
      assert.ok(result.retryAfterMs > 55000 && result.retryAfterMs <= 60000);
    }

    const ttl = Number(await f.first.send("PTTL", [f.keys[0]!]));

    assert.ok(ttl > 55000 && ttl <= 60000);
  },
);

verify(
  "separate keys and teams have independent admission windows",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    const identities = [
      { ...f.identity, rpm: 1 },
      { ...f.identity, keyId: randomUUID(), rpm: 1 },
      { ...f.identity, teamId: randomUUID(), rpm: 1 },
    ];

    f.keys.push(...identities.slice(1).map(rateLimitKey));

    for (const identity of identities) {
      assert.equal((await f.store.consume(identity)).allowed, true);
      assert.equal((await f.other.consume(identity)).allowed, false);
    }
  },
);

verify(
  "expired admissions are pruned while recent admissions remain",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    const now = await f.now();

    await f.first.send("ZADD", [
      f.keys[0]!,
      String(now - 61000),
      "expired",
      String(now - 10000),
      "recent",
    ]);

    assert.equal(
      (await f.store.consume({ ...f.identity, rpm: 2 })).allowed,
      true,
    );
    assert.equal(Number(await f.first.send("ZCARD", [f.keys[0]!])), 2);
    assert.equal(await f.first.send("ZSCORE", [f.keys[0]!, "expired"]), null);
    assert.notEqual(await f.first.send("ZSCORE", [f.keys[0]!, "recent"]), null);
  },
);

verify(
  "denials preserve TTL and return time until enough slots expire after a limit decrease",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    const now = await f.now();

    await f.first.send("ZADD", [
      f.keys[0]!,
      String(now - 40000),
      "oldest",
      String(now - 20000),
      "middle",
      String(now - 1000),
      "newest",
    ]);
    await f.first.send("PEXPIRE", [f.keys[0]!, "12345"]);

    const result = await f.store.consume({ ...f.identity, rpm: 2 });

    assert.equal(result.allowed, false);
    assert.ok(result.retryAfterMs > 35000 && result.retryAfterMs <= 40000);
    assert.ok(Number(await f.first.send("PTTL", [f.keys[0]!])) <= 12345);
    assert.equal(Number(await f.first.send("ZCARD", [f.keys[0]!])), 3);
  },
);

verify(
  "admissions at the same millisecond remain distinct and use only server time",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    const start = await f.now();

    await Promise.all(
      Array.from({ length: 5 }, () => f.store.consume(f.identity)),
    );

    const entries = (await f.first.send("ZRANGE", [
      f.keys[0]!,
      "0",
      "-1",
    ])) as string[];
    const scores = await Promise.all(
      entries.map((entry) => f.first.send("ZSCORE", [f.keys[0]!, entry])),
    );
    const end = await f.now();

    assert.equal(entries.length, 5);
    assert.equal(new Set(entries).size, 5);

    for (const score of scores) {
      assert.ok(Number(score) >= start && Number(score) <= end);
    }
  },
);

verify("Redis expiration restores capacity for an inactive key", async (t) => {
  const f = await fixture();

  t.after(() => f.cleanup());

  const identity = { ...f.identity, rpm: 1 };

  assert.equal((await f.store.consume(identity)).allowed, true);
  assert.equal((await f.store.consume(identity)).allowed, false);

  // Only this disposable test key is accelerated; production TTL remains 60s.
  await f.first.send("PEXPIRE", [f.keys[0]!, "10"]);
  await sleep(30);

  assert.equal((await f.other.consume(identity)).allowed, true);
});
