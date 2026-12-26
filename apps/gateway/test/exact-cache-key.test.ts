import assert from "node:assert/strict";
import { test } from "node:test";
import { exactCacheKey } from "../src/cache/exact-cache-key.js";
import { faq } from "./exact-cache.fixtures.js";
import { cacheableText } from "../src/cache/cache-eligibility.js";
import { completion } from "./chat.fixtures.js";

const keyInput = {
  teamId: "team-one",
  requestedModel: "auto",
  request: { messages: faq.messages },
  providers: [{ name: "openai" as const, model: "first" }],
  routing: {
    routingRevision: 1,
    routingStrategy: "priority" as const,
    routingBasis: "configured_priority" as const,
    routeHash: "a".repeat(64),
  },
  topicsRevision: 1,
  topicsVersion: "literal-v1",
  piiVersion: "patterns-v1",
  execution: { max_completion_tokens: 2048, pricingVersion: "first" },
};

test("canonical keys ignore object insertion order while retaining array order and string bytes", () => {
  const a = exactCacheKey(keyInput);
  const b = exactCacheKey({
    ...keyInput,
    request: { messages: faq.messages },
    execution: { pricingVersion: "first", max_completion_tokens: 2048 },
  });

  assert.equal(a, b);
  assert.match(a, /^cache:exact:v1:[a-f0-9]{64}$/);
  assert.equal(a.includes("refund"), false);
  assert.equal(a.includes("team-one"), false);
});

for (const change of [
  { teamId: "team-two" },
  { requestedModel: "other" },
  { request: { messages: faq.messages, temperature: 1 } },
  { providers: [{ name: "openai" as const, model: "second" }] },
  { topicsRevision: 2 },
  { topicsVersion: "new" },
  { piiVersion: "new" },
  { routing: { ...keyInput.routing, routingRevision: 2 } },
  { routing: { ...keyInput.routing, routeHash: "b".repeat(64) } },
  { execution: { max_completion_tokens: 1024, pricingVersion: "first" } },
  { execution: { max_completion_tokens: 2048, pricingVersion: "second" } },
]) {
  test(`key is invalidated by ${JSON.stringify(change)}`, () => {
    assert.notEqual(
      exactCacheKey(keyInput),
      exactCacheKey({ ...keyInput, ...change }),
    );
  });
}

test("malformed, oversized and extended provider outputs are not cache candidates", () => {
  for (const result of [
    null,
    {},
    { ...completion, choices: null },
    {
      ...completion,
      choices: [
        {
          ...completion.choices[0]!,
          message: { role: "assistant", content: "x".repeat(65537) },
        },
      ],
    },
    {
      ...completion,
      choices: [
        {
          ...completion.choices[0]!,
          message: { role: "assistant", content: "Hello", audio: {} },
        },
      ],
    },
    {
      ...completion,
      choices: [
        {
          ...completion.choices[0]!,
          message: { role: "assistant", content: "Hello", tool_calls: [] },
        },
      ],
    },
  ]) {
    assert.equal(cacheableText(result), null);
  }
});

test("cache admission reuses structured PII protection, including escaped JSON and model metadata", () => {
  const escaped = JSON.stringify({ email: "test@example.com" }).replace(
    "@",
    "\\u0040",
  );

  assert.equal(
    cacheableText({
      ...completion,
      choices: [
        {
          ...completion.choices[0]!,
          message: { role: "assistant", content: escaped },
        },
      ],
    }),
    null,
  );
  assert.equal(
    cacheableText({ ...completion, model: "test@example.com" }),
    null,
  );
});
