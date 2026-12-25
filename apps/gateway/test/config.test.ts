import { test } from "node:test";
import assert from "node:assert/strict";
import { readConfig } from "../src/config.js";

test("safe defaults require no provider credentials", () => {
  const config = readConfig({});

  assert.equal(config.GATEWAY_PORT, 4000);
  assert.equal(config.GATEWAY_HOST, "127.0.0.1");
  assert.equal(config.ENABLE_EVAL_HOOKS, false);
  assert.equal(config.OPENAI_API_KEY, undefined);
});

test("parses explicit booleans rather than truthiness", () => {
  assert.equal(
    readConfig({ ENABLE_EVAL_HOOKS: "false" }).ENABLE_EVAL_HOOKS,
    false,
  );
  assert.equal(
    readConfig({ ENABLE_EVAL_HOOKS: "true" }).ENABLE_EVAL_HOOKS,
    true,
  );
  assert.throws(() => readConfig({ ENABLE_EVAL_HOOKS: "yes" }));
});

test("rejects invalid ports without echoing input", () => {
  for (const value of ["0", "65536", "4000abc", "3.5", "", "sensitive-input"]) {
    assert.throws(() => readConfig({ GATEWAY_PORT: value }), {
      message: "Invalid gateway configuration fields: GATEWAY_PORT",
    });
  }
});

test("Redis URL accepts only Redis protocols and configuration errors hide credentials", () => {
  assert.equal(
    readConfig({ REDIS_URL: "redis://127.0.0.1:6379" }).REDIS_URL,
    "redis://127.0.0.1:6379",
  );
  assert.equal(
    readConfig({ REDIS_URL: "rediss://127.0.0.1:6379" }).REDIS_URL,
    "rediss://127.0.0.1:6379",
  );
  assert.throws(
    () => readConfig({ REDIS_URL: "https://user:private@localhost" }),
    (error: unknown) =>
      error instanceof Error &&
      error.message.includes("REDIS_URL") &&
      !error.message.includes("private"),
  );
});
