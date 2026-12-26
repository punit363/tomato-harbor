import assert from "node:assert/strict";
import { test } from "node:test";
import { redactRequest } from "../src/guardrails/pii/redact-request.js";
import { PiiRedactionError } from "../src/guardrails/pii/pii.types.js";

const clean = (content: string) =>
  redactRequest({ messages: [{ role: "user", content }] });
const unsafe = (error: unknown) =>
  error instanceof PiiRedactionError && error.code === "pii_unsafe_structure";

for (const content of [
  '{"customer":"test\\u0040example.com","customer":"safe"}',
  '{"custom\\u0065r":"test\\u0040example.com","customer":"safe"}',
  '{"nested":[{"phone":"\\u0039\\u0038\\u0037\\u0036\\u0035\\u0034\\u0033\\u0032\\u0031\\u0030","phone":"safe"}]}',
]) {
  test("escaped PII cannot survive in a value discarded by a duplicate decoded key", () => {
    assert.throws(() => clean(content), unsafe);
  });
}

for (const value of [
  "9007199254740993",
  "0.10000000000000001",
  "1e400",
  "1e-400",
  "-0",
]) {
  test(`JSON transformation rejects a lossy numeric token ${value}`, () => {
    assert.throws(
      () => clean(`{"orderId":${value},"email":"test@example.com"}`),
      unsafe,
    );
  });
}

test("exact decimal/exponent values and identical keys in separate objects remain valid", () => {
  const result = clean(
    '{"orders":[{"id":193},{"id":194}],"amount":12.50,"ratio":1e-3,"count":9007199254740992,"email":"test@example.com"}',
  );

  assert.deepEqual(JSON.parse(String(result.request.messages[0]?.content)), {
    orders: [{ id: 193 }, { id: 194 }],
    amount: 12.5,
    ratio: 0.001,
    count: 9007199254740992,
    email: "[EMAIL]",
  });
});
