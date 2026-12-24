import assert from "node:assert/strict";
import { test } from "node:test";
import { createGeminiProvider } from "../src/providers/gemini.provider.js";
import { ProviderError } from "../src/providers/provider-error.js";
import { geminiOptions, geminiRequest } from "./gemini.fixtures.js";

for (const [status, googleStatus] of [
  [400, "INVALID_ARGUMENT"],
  [403, "PERMISSION_DENIED"],
  [429, "RESOURCE_EXHAUSTED"],
  [503, "UNAVAILABLE"],
] as const) {
  test(`Gemini ${googleStatus} is sanitized with one SDK attempt`, async () => {
    let calls = 0;
    const provider = createGeminiProvider({
      ...geminiOptions,
      fetch: async () => {
        calls += 1;

        return Response.json(
          {
            error: {
              code: status,
              status: googleStatus,
              message: "private@example.com synthetic-gemini-key",
            },
          },
          { status, headers: { "retry-after": "3" } },
        );
      },
    });

    await assert.rejects(provider.complete(geminiRequest), (error: unknown) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.status, status);
      assert.equal(error.retryable, status === 429 || status === 503);
      assert.equal(error.retryAfterMs, 3000);
      assert.ok(!String(error).includes("private@example.com"));
      assert.ok(!JSON.stringify(error).includes("synthetic-gemini-key"));
      assert.ok(!String(error).includes("OpenAI"));
      assert.equal(error.cause, undefined);

      return true;
    });

    assert.equal(calls, 1);
  });
}

test("Gemini cancelled before completion or stream never calls transport", async () => {
  let calls = 0;
  const provider = createGeminiProvider({
    ...geminiOptions,
    fetch: async () => {
      calls += 1;

      throw new Error("must not execute");
    },
  });
  const signal = AbortSignal.abort("private reason");
  const isCancelled = (error: unknown) =>
    error instanceof ProviderError &&
    error.code === "provider_cancelled" &&
    !error.retryable;

  await assert.rejects(provider.complete(geminiRequest, signal), isCancelled);
  await assert.rejects(async () => {
    for await (const event of provider.stream(geminiRequest, signal)) {
      assert.fail(`cancelled stream must not yield ${event.id}`);
    }
  }, isCancelled);

  assert.equal(calls, 0);
});

test("Gemini transport failure does not retain network error details or retry", async () => {
  let calls = 0;
  const provider = createGeminiProvider({
    ...geminiOptions,
    fetch: async () => {
      calls += 1;

      throw new TypeError("private host detail");
    },
  });

  await assert.rejects(
    provider.complete(geminiRequest),
    (error: unknown) =>
      error instanceof ProviderError &&
      error.code === "provider_unavailable" &&
      error.retryable &&
      !String(error).includes("private"),
  );

  assert.equal(calls, 1);
});
