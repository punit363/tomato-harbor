import assert from "node:assert/strict";
import { test } from "node:test";
import { createOpenAIProvider } from "../src/providers/openai.provider.js";
import { ProviderError } from "../src/providers/provider-error.js";
import { request } from "./openai.fixtures.js";

const options = { apiKey: "synthetic-key", model: "configured-model" };

for (const status of [400, 401, 403, 404, 408, 422, 429, 500, 503]) {
  test(`HTTP ${status} is classified without retries or exposing provider payloads`, async () => {
    let calls = 0;
    const provider = createOpenAIProvider({
      ...options,
      fetch: async () => {
        calls += 1;

        return Response.json(
          {
            error: {
              message: "secret@example.com synthetic-key",
              code: "private",
            },
          },
          { status, headers: { "retry-after": "2" } },
        );
      },
    });

    await assert.rejects(provider.complete(request), (error: unknown) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.status, status);
      assert.equal(
        error.retryable,
        status === 408 || status === 429 || status >= 500,
      );
      assert.equal(error.retryAfterMs, 2000);
      assert.ok(!JSON.stringify(error).includes("secret@example.com"));
      assert.ok(!String(error).includes("synthetic-key"));
      assert.equal(error.cause, undefined);

      return true;
    });

    assert.equal(calls, 1);
  });
}

test("pre-cancelled requests never call transport", async () => {
  let calls = 0;
  const provider = createOpenAIProvider({
    ...options,
    fetch: async () => {
      calls += 1;

      throw new Error("must not execute");
    },
  });
  const signal = AbortSignal.abort("private reason");

  await assert.rejects(
    provider.complete(request, signal),
    (error: unknown) =>
      error instanceof ProviderError &&
      error.code === "provider_cancelled" &&
      !error.retryable,
  );

  assert.equal(calls, 0);
});

test("network failure is retryable but adapter performs one attempt", async () => {
  let calls = 0;
  const provider = createOpenAIProvider({
    ...options,
    fetch: async () => {
      calls += 1;

      throw new TypeError("secret network detail");
    },
  });

  await assert.rejects(
    provider.complete(request),
    (error: unknown) =>
      error instanceof ProviderError &&
      error.code === "provider_unavailable" &&
      error.retryable,
  );

  assert.equal(calls, 1);
});

test("SDK timeout cancels transport without hidden retries", async () => {
  let calls = 0;
  const provider = createOpenAIProvider({
    ...options,
    timeoutMs: 5,
    fetch: async (_url, init) => {
      calls += 1;

      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("aborted", "AbortError")),
          { once: true },
        );
      });
    },
  });

  await assert.rejects(
    provider.complete(request),
    (error: unknown) =>
      error instanceof ProviderError &&
      error.code === "provider_timeout" &&
      error.retryable,
  );

  assert.equal(calls, 1);
});
