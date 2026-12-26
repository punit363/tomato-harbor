import assert from "node:assert/strict";
import { test } from "node:test";
import {
  normalizedUsage,
  createUsageCollector,
} from "../src/budgets/execution/provider-usage.js";
import { chunk, completion } from "./chat.fixtures.js";

test("normalization counts cached/reasoning subsets without counting them twice", () => {
  assert.deepEqual(
    normalizedUsage({
      prompt_tokens: 100,
      completion_tokens: 20,
      total_tokens: 120,
      prompt_tokens_details: { cached_tokens: 40 },
      completion_tokens_details: { reasoning_tokens: 15 },
    }),
    { inputTokens: 100, cachedInputTokens: 40, outputTokens: 20 },
  );
  assert.deepEqual(normalizedUsage(completion.usage), {
    inputTokens: 10,
    cachedInputTokens: 0,
    outputTokens: 2,
  });
});

for (const usage of [
  undefined,
  null,
  {},
  { prompt_tokens: -1, completion_tokens: 2, total_tokens: 1 },
  { prompt_tokens: 10, completion_tokens: 2, total_tokens: 99 },
  {
    prompt_tokens: 10,
    completion_tokens: 2,
    total_tokens: 12,
    prompt_tokens_details: { cached_tokens: 11 },
  },
  {
    prompt_tokens: 10,
    completion_tokens: 2,
    total_tokens: 12,
    completion_tokens_details: { reasoning_tokens: 3 },
  },
  {
    prompt_tokens: 10,
    completion_tokens: 2,
    total_tokens: 12,
    prompt_tokens_details: { audio_tokens: 1 },
  },
  {
    prompt_tokens: Number.MAX_SAFE_INTEGER,
    completion_tokens: 1,
    total_tokens: Number.MAX_SAFE_INTEGER,
  },
]) {
  test(`invalid/unpriced usage ${JSON.stringify(usage)} stays unknown`, () => {
    assert.equal(normalizedUsage(usage), undefined);
  });
}

test("stream collector sees hidden usage and rejects conflicting/malformed totals", () => {
  const collector = createUsageCollector();

  collector.observe(chunk);
  collector.observe({ ...chunk, choices: [], usage: completion.usage });

  assert.equal(collector.confirmed()?.inputTokens, 10);

  collector.observe({
    ...chunk,
    choices: [],
    usage: { prompt_tokens: 11, completion_tokens: 2, total_tokens: 13 },
  });

  assert.equal(collector.confirmed(), undefined);

  const malformed = createUsageCollector();

  malformed.observe({
    ...chunk,
    usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 50 },
  });
  malformed.observe({ ...chunk, usage: completion.usage });

  assert.equal(malformed.confirmed(), undefined);
});
