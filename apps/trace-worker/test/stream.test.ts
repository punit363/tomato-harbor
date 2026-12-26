import assert from "node:assert/strict";
import { test } from "node:test";
import { createTraceStream } from "../src/redis/stream.js";
import { StreamGroupExists, createWorkerRedis } from "../src/redis/client.js";

for (const reply of [
  "not-json",
  JSON.stringify({ unexpected: true }),
  JSON.stringify([["invalid-id", ["event", "{}"]]]),
  JSON.stringify([["1-0", ["event", 42]]]),
]) {
  test(`invalid stream reply is not silently discarded: ${reply}`, async () => {
    const stream = createTraceStream({ send: async () => reply }, "fixture");

    await assert.rejects(stream.read());
  });
}

test("group creation ignores only the sanitized group-already-exists condition", async () => {
  const existing = createTraceStream(
    {
      send: async () => {
        throw new StreamGroupExists();
      },
    },
    "fixture",
  );
  const failure = createTraceStream(
    {
      send: async () => {
        throw new Error("unavailable");
      },
    },
    "fixture",
  );

  await assert.doesNotReject(existing.initialize());
  await assert.rejects(failure.initialize());
});

test("pending recovery validates cursor/shape and preserves empty Lua lists", async () => {
  const empty = createTraceStream(
    { send: async () => JSON.stringify(["0-0", {}, {}]) },
    "fixture",
  );

  assert.deepEqual(await empty.reclaim("0-0"), {
    cursor: "0-0",
    messages: [],
    deleted: 0,
  });

  const invalid = createTraceStream(
    { send: async () => JSON.stringify(["private-cursor", [], []]) },
    "fixture",
  );

  await assert.rejects(invalid.reclaim("0-0"));
});

test("ACK accepts already-acknowledged replay but rejects corrupt replies", async () => {
  for (const result of [0, 1]) {
    await createTraceStream(
      { send: async () => result },
      "fixture",
    ).acknowledge("1-0");
  }

  await assert.rejects(
    createTraceStream({ send: async () => "private" }, "fixture").acknowledge(
      "1-0",
    ),
  );
});

test("Redis transport fails boundedly and never exposes raw connection information", async () => {
  const client = createWorkerRedis("redis://127.0.0.1:1");

  try {
    await assert.rejects(client.send("PING", []), {
      message: "Trace Redis unavailable",
    });
  } finally {
    client.close();
  }

  await assert.rejects(client.send("PING", []), {
    message: "Trace Redis closed",
  });
});
