import assert from "node:assert/strict";
import { test } from "node:test";
import { createRedisExactCache } from "../src/cache/redis-exact-cache.store.js";

const key = `cache:exact:v1:${"a".repeat(64)}`;
const value = {
  model: "fixture-model",
  content: "Refunds take several business days.",
};

const fixture = () => {
  const calls: { command: string; args: string[] }[] = [];
  let stored: unknown = null;
  const store = createRedisExactCache({
    send: async (command, args) => {
      calls.push({ command, args });

      if (command === "SET") {
        stored = args[1];
        return "OK";
      }

      return stored;
    },
  });

  return {
    store,
    calls,
    replace: (data: unknown) => {
      stored = data;
    },
  };
};

test("Redis cache uses bounded EX expiration and a validated versioned payload", async () => {
  const f = fixture();

  await f.store.put(key, value);

  const write = f.calls[0]!;

  assert.equal(write.command, "SET");
  assert.deepEqual(write.args.slice(2), ["EX", "3600"]);
  assert.equal(write.args[0], key);
  assert.deepEqual(await f.store.get(key), value);

  const payload = JSON.parse(write.args[1]!);

  assert.deepEqual(
    Object.keys(payload).sort(),
    ["version", "key", "expiresAt", "model", "content"].sort(),
  );
  assert.equal(payload.key, key);
});

test("invalid keys and oversize writes never reach Redis", async () => {
  const f = fixture();

  await f.store.put("raw-question", value);
  await f.store.put(key, { ...value, content: "x".repeat(65536) });
  await f.store.put(key, { ...value, content: "🙂".repeat(20000) });

  assert.equal(await f.store.get("raw-question"), null);
  assert.equal(f.calls.length, 0);
});

test("corrupt, expired, wrong-key and oversized Redis values become misses", async () => {
  const f = fixture();
  const envelope = { version: 1, key, expiresAt: Date.now() + 10000, ...value };

  for (const data of [
    null,
    123,
    Buffer.from("value"),
    "broken",
    "x".repeat(65537),
    JSON.stringify({ ...envelope, version: 2 }),
    JSON.stringify({ ...envelope, key: `cache:exact:v1:${"b".repeat(64)}` }),
    JSON.stringify({ ...envelope, expiresAt: Date.now() - 1 }),
    JSON.stringify({ ...envelope, expiresAt: Date.now() + 7200000 }),
    JSON.stringify({ ...envelope, rawQuestion: "unsafe" }),
  ]) {
    f.replace(data);

    assert.equal(await f.store.get(key), null);
  }
});

test("Redis expiry follows validated per-team TTL rather than a fixed hour", async () => {
  const f = fixture();

  await f.store.put(key, value, 30);

  assert.deepEqual(f.calls[0]!.args.slice(2), ["EX", "30"]);
  assert.deepEqual(await f.store.get(key, 30), value);

  await f.store.put(key, value, 86401);

  assert.equal(f.calls.filter((x) => x.command === "SET").length, 1);
});
