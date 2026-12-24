import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";
import { createGeminiProvider } from "../src/providers/gemini.provider.js";
import { ProviderError } from "../src/providers/provider-error.js";
import {
  geminiChunk,
  geminiOptions,
  geminiRequest,
  geminiSSE,
  geminiToolCall,
  geminiUsage,
} from "./gemini.fixtures.js";

test("Gemini lazily streams text, tool fragments, signature metadata and final usage", async () => {
  let calls = 0;
  const events = [
    geminiChunk,
    {
      ...geminiChunk,
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              {
                ...geminiToolCall,
                index: 0,
                function: { name: "get_order", arguments: '{"id":' },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    },
    {
      ...geminiChunk,
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [{ index: 0, function: { arguments: '"193"}' } }],
          },
          finish_reason: "tool_calls",
        },
      ],
    },
    { ...geminiChunk, choices: [], usage: geminiUsage },
  ];
  const provider = createGeminiProvider({
    ...geminiOptions,
    fetch: async (url, init) => {
      const body = JSON.parse(String(init?.body));

      calls += 1;
      assert.equal(
        new URL(String(url)).hostname,
        "generativelanguage.googleapis.com",
      );
      assert.equal(body.stream, true);
      assert.deepEqual(body.stream_options, { include_usage: true });

      return geminiSSE(events);
    },
  });
  const stream = provider.stream(geminiRequest);
  const received: ChatCompletionChunk[] = [];

  assert.equal(calls, 0);

  for await (const event of stream) {
    received.push(event);
  }

  assert.equal(calls, 1);
  assert.deepEqual(received, events);
});

test("Gemini early consumer exit cancels upstream", async () => {
  let upstreamSignal: AbortSignal | null | undefined;
  const provider = createGeminiProvider({
    ...geminiOptions,
    fetch: async (_url, init) => {
      upstreamSignal = init?.signal;

      return geminiSSE([geminiChunk, geminiChunk]);
    },
  });

  for await (const event of provider.stream(geminiRequest)) {
    assert.equal(event.id, geminiChunk.id);
    break;
  }

  assert.equal(upstreamSignal?.aborted, true);
});

test("Gemini stream cancellation is sanitized and not retryable", async () => {
  const controller = new AbortController();
  const provider = createGeminiProvider({
    ...geminiOptions,
    fetch: async () => geminiSSE([geminiChunk, geminiChunk]),
  });

  await assert.rejects(
    async () => {
      for await (const event of provider.stream(
        geminiRequest,
        controller.signal,
      )) {
        assert.equal(event.id, geminiChunk.id);
        controller.abort("private cancellation reason");
      }
    },
    (error: unknown) =>
      error instanceof ProviderError &&
      error.code === "provider_cancelled" &&
      !error.retryable &&
      !String(error).includes("private"),
  );
});

test("Gemini mid-stream error keeps prior chunks but hides provider payloads", async () => {
  const provider = createGeminiProvider({
    ...geminiOptions,
    fetch: async () =>
      geminiSSE([
        geminiChunk,
        {
          error: {
            code: 503,
            status: "UNAVAILABLE",
            message: "private@example.com",
          },
        },
      ]),
  });
  const received: ChatCompletionChunk[] = [];

  await assert.rejects(
    async () => {
      for await (const event of provider.stream(geminiRequest)) {
        received.push(event);
      }
    },
    (error: unknown) =>
      error instanceof ProviderError &&
      !String(error).includes("private@example.com"),
  );

  assert.deepEqual(received, [geminiChunk]);
});
