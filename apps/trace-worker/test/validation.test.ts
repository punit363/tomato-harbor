import assert from "node:assert/strict";
import { test } from "node:test";
import { persistTraceMessage } from "../src/process-message.js";
import { readWorkerConfig } from "../src/config.js";
import { fixture, message } from "./worker.fixtures.js";

for (const [fields, reason] of [
  [["other", "private"], "invalid_fields"],
  [["event", "{}", "event", "{}"], "invalid_fields"],
  [["event", "private{"], "invalid_json"],
  [["event", "x".repeat(8193)], "oversized_payload"],
  [["event", "null"], "invalid_event"],
] as const) {
  test(`rejects ${reason} using only hash/IDs`, async () => {
    const f = fixture();

    await persistTraceMessage(
      { id: "1-0", fields: [...fields] },
      f.store,
      "stream",
    );

    assert.equal(f.records.size, 0);
    assert.equal(f.rejections[0]?.reason, reason);
    assert.doesNotMatch(JSON.stringify(f.rejections), /private/);
  });
}

test("shared contract rejects an unknown raw field at consumer validation", async () => {
  const f = fixture();
  const input = message();
  const event = JSON.parse(input.fields[1]!);

  event.prompt = "private customer text";
  input.fields[1] = JSON.stringify(event);
  await persistTraceMessage(input, f.store, "stream");

  assert.equal(f.rejections[0]?.reason, "invalid_event");
});

test("worker configuration requires private dependencies and hides connection credentials", () => {
  for (const env of [
    { DATABASE_URL: "private-invalid-url", REDIS_URL: "redis://localhost" },
    {},
    {
      DATABASE_URL: "https://private:secret@host",
      REDIS_URL: "redis://localhost",
    },
    {
      DATABASE_URL: "postgres://localhost/db",
      REDIS_URL: "https://private:secret@host",
    },
  ]) {
    assert.throws(() => readWorkerConfig(env), {
      message: "Trace worker requires valid DATABASE_URL and REDIS_URL",
    });
  }

  const env = {
    DATABASE_URL: "postgres://localhost/db",
    REDIS_URL: "redis://localhost",
  };

  assert.notEqual(
    readWorkerConfig(env).consumer,
    readWorkerConfig(env).consumer,
  );
});

test("metadata identity fields cannot smuggle arbitrary contact strings", async () => {
  const f = fixture();
  const input = message();
  const event = JSON.parse(input.fields[1]!);

  event.teamId = "private@example.com";
  input.fields[1] = JSON.stringify(event);
  await persistTraceMessage(input, f.store, "stream");

  assert.equal(f.records.size, 0);
  assert.equal(f.rejections[0]?.reason, "invalid_event");
  assert.doesNotMatch(JSON.stringify(f.rejections), /private@example/);
});
