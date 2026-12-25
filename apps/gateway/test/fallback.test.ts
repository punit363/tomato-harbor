import assert from "node:assert/strict";
import { test } from "node:test";
import { providerWithFallback } from "../src/services/fallback.service.js";
import { ProviderError } from "../src/providers/provider-error.js";
import {
  chatFixture,
  chatInput,
  completion,
  fakeProvider,
} from "./chat.fixtures.js";

for (const error of [
  new ProviderError("provider_rate_limited", true, 429),
  new ProviderError("provider_unavailable", true, 503),
  new ProviderError("provider_timeout", true),
]) {
  test(`HTTP completion recovers from ${error.code}`, async (t) => {
    const calls: string[] = [];
    const f = chatFixture([
      fakeProvider({
        complete: async () => {
          calls.push("openai");
          throw error;
        },
      }),
      fakeProvider({
        name: "gemini",
        model: "gemini-model",
        complete: async () => {
          calls.push("gemini");
          return { ...completion, model: "gemini-model" };
        },
      }),
    ]);

    t.after(() => f.client.close());

    const response = await f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload: chatInput,
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().model, "gemini-model");
    assert.deepEqual(response.json().usage, completion.usage);
    assert.deepEqual(calls, ["openai", "openai", "gemini"]);
  });
}

for (const error of [
  new ProviderError("provider_rejected_request", false, 400),
  new ProviderError("provider_rejected_request", false, 401),
  new Error("unknown failure"),
]) {
  test(`non-retryable ${String(error)} does not fail over`, async () => {
    let called = false;
    const provider = providerWithFallback(
      [
        fakeProvider({
          complete: async () => {
            throw error;
          },
        }),
        fakeProvider({
          name: "gemini",
          complete: async () => {
            called = true;
            return completion;
          },
        }),
      ],
      "auto",
    )!;

    await assert.rejects(
      provider.complete({ messages: [] }),
      (actual) => actual === error,
    );

    assert.equal(called, false);
  });
}

test("explicit Gemini model starts there; each provider is attempted once on exhaustion", async () => {
  const calls: string[] = [];
  const failure = new ProviderError("provider_unavailable", true, 503);
  const providers = [
    fakeProvider({
      complete: async () => {
        calls.push("openai");
        throw failure;
      },
    }),
    fakeProvider({
      name: "gemini",
      model: "gemini-model",
      complete: async () => {
        calls.push("gemini");
        throw failure;
      },
    }),
  ];
  const provider = providerWithFallback(
    [...providers, fakeProvider()],
    "gemini-model",
  )!;

  await assert.rejects(
    provider.complete({ messages: [] }),
    (error) => error === failure,
  );

  assert.deepEqual(calls, ["gemini", "openai"]);
  assert.equal(providerWithFallback([], "auto"), undefined);
});

test("aborted requests never attempt the alternate provider", async () => {
  const controller = new AbortController();
  let called = false;
  const provider = providerWithFallback(
    [
      fakeProvider({
        complete: async () => {
          controller.abort();
          throw new ProviderError("provider_timeout", true);
        },
      }),
      fakeProvider({
        name: "gemini",
        complete: async () => {
          called = true;
          return completion;
        },
      }),
    ],
    "auto",
  )!;

  await assert.rejects(provider.complete({ messages: [] }, controller.signal));

  assert.equal(called, false);
});
