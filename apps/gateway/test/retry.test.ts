import assert from "node:assert/strict";
import { test } from "node:test";
import { providerWithRetry } from "../src/services/retry.service.js";
import { providerWithFallback } from "../src/services/fallback.service.js";
import { retryDelay, waitForRetry } from "../src/services/retry-delay.js";
import { ProviderError } from "../src/providers/provider-error.js";
import { completion, fakeProvider } from "./chat.fixtures.js";

const request = { messages: [] };
const transient = new ProviderError("provider_unavailable", true, 503);

test("retry delay has bounded jitter and honors Retry-After without retrying early", () => {
  assert.equal(
    retryDelay(transient, 0, () => 0),
    200,
  );
  assert.equal(
    retryDelay(transient, 0, () => 1),
    400,
  );
  assert.equal(retryDelay(transient, 1), undefined);
  assert.equal(
    retryDelay(
      new ProviderError("provider_rate_limited", true, 429, 1500),
      0,
      () => 0,
    ),
    1500,
  );
  assert.equal(
    retryDelay(new ProviderError("provider_rate_limited", true, 429, 2000), 0),
    2000,
  );

  for (const delay of [2001, -1, Infinity, NaN]) {
    assert.equal(
      retryDelay(
        new ProviderError("provider_rate_limited", true, 429, delay),
        0,
      ),
      undefined,
    );
  }
});

test("a transient failure retries once and returns actual provider usage", async () => {
  let calls = 0;
  const delays: number[] = [];
  const provider = providerWithRetry(
    fakeProvider({
      complete: async () => {
        calls += 1;

        if (calls === 1) throw transient;

        return completion;
      },
    }),
    {
      random: () => 0,
      wait: async (delay) => {
        delays.push(delay);
      },
    },
  );

  assert.deepEqual(await provider.complete(request), completion);
  assert.equal(calls, 2);
  assert.deepEqual(delays, [200]);
});

test("retry exhaustion precedes alternate-provider retry and remains bounded", async () => {
  const calls: string[] = [];
  const wrapped = ["openai", "gemini"].map((name) =>
    providerWithRetry(
      fakeProvider({
        name: name as "openai" | "gemini",
        model: `${name}-model`,
        complete: async () => {
          calls.push(name);
          throw transient;
        },
      }),
      { wait: async () => undefined },
    ),
  );
  const provider = providerWithFallback(wrapped, "auto")!;

  await assert.rejects(
    provider.complete(request),
    (error) => error === transient,
  );

  assert.deepEqual(calls, ["openai", "openai", "gemini", "gemini"]);
});

for (const error of [
  new Error("unknown"),
  new ProviderError("provider_rejected_request", false, 400),
  new ProviderError("provider_rejected_request", false, 401),
]) {
  test(`no retry for ${String(error)}`, async () => {
    let calls = 0;
    const provider = providerWithRetry(
      fakeProvider({
        complete: async () => {
          calls += 1;
          throw error;
        },
      }),
      { wait: async () => assert.fail("must not wait") },
    );

    await assert.rejects(
      provider.complete(request),
      (actual) => actual === error,
    );

    assert.equal(calls, 1);
  });
}

test("long Retry-After skips primary retry and proceeds to fallback", async () => {
  let primaryCalls = 0;
  const primary = providerWithRetry(
    fakeProvider({
      complete: async () => {
        primaryCalls += 1;
        throw new ProviderError("provider_rate_limited", true, 429, 60000);
      },
    }),
    { wait: async () => assert.fail("must not wait") },
  );
  const provider = providerWithFallback(
    [primary, fakeProvider({ name: "gemini" })],
    "auto",
  )!;

  assert.deepEqual(await provider.complete(request), completion);
  assert.equal(primaryCalls, 1);
});

test("cancellation during the real backoff timer stops retry and fallback", async () => {
  const controller = new AbortController();
  let waiting: () => void = () => undefined;
  const began = new Promise<void>((resolve) => {
    waiting = resolve;
  });
  let calls = 0;
  const primary = providerWithRetry(
    fakeProvider({
      complete: async () => {
        calls += 1;
        throw transient;
      },
    }),
    {
      wait: (delay, signal) => {
        waiting();
        return waitForRetry(delay, signal);
      },
    },
  );
  const provider = providerWithFallback(
    [
      primary,
      fakeProvider({
        name: "gemini",
        complete: async () => assert.fail("must not fall back"),
      }),
    ],
    "auto",
  )!;
  const pending = provider.complete(request, controller.signal);
  const rejection = assert.rejects(pending);

  await began;
  controller.abort();
  await rejection;

  assert.equal(calls, 1);
});
