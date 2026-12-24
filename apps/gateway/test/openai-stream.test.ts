import assert from "node:assert/strict";
import { test } from "node:test";
import { createOpenAIProvider } from "../src/providers/openai.provider.js";
import { ProviderError } from "../src/providers/provider-error.js";
import { chunk, completion, request, sse } from "./openai.fixtures.js";

const options = { apiKey: "synthetic-key", model: "configured-model" };

test("SDK stream preserves text, partial tool arguments and final usage", async () => {
  const events = [
    chunk,
    {
      ...chunk,
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "call-1",
                type: "function",
                function: { name: "get_order", arguments: '{"id":' },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    },
    {
      ...chunk,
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
    { ...chunk, choices: [], usage: completion.usage },
  ];
  const provider = createOpenAIProvider({
    ...options,
    fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body));

      assert.equal(body.stream, true);
      assert.deepEqual(body.stream_options, { include_usage: true });

      return sse(events);
    },
  });
  const received = [];

  for await (const event of provider.stream(request)) {
    received.push(event);
  }

  assert.deepEqual(received, events);
});

test("stopping stream consumption aborts upstream", async () => {
  let upstreamSignal: AbortSignal | null | undefined;
  const provider = createOpenAIProvider({
    ...options,
    fetch: async (_url, init) => {
      upstreamSignal = init?.signal;

      return sse([chunk, chunk]);
    },
  });

  for await (const event of provider.stream(request)) {
    assert.equal(event.id, chunk.id);
    break;
  }

  assert.equal(upstreamSignal?.aborted, true);
});

test("cancellation during streaming becomes a sanitized non-retryable error", async () => {
  const controller = new AbortController();
  const provider = createOpenAIProvider({
    ...options,
    fetch: async () => sse([chunk, chunk]),
  });

  await assert.rejects(
    async () => {
      for await (const event of provider.stream(request, controller.signal)) {
        assert.equal(event.id, chunk.id);
        controller.abort(new Error("private customer content"));
      }
    },
    (error: unknown) =>
      error instanceof ProviderError &&
      error.code === "provider_cancelled" &&
      !error.retryable &&
      !error.message.includes("private"),
  );
});

test("mid-stream provider errors are sanitized", async () => {
  const provider = createOpenAIProvider({
    ...options,
    fetch: async () =>
      sse([chunk, { error: { message: "private customer content" } }]),
  });
  const received = [];

  await assert.rejects(
    async () => {
      for await (const event of provider.stream(request)) {
        received.push(event);
      }
    },
    (error: unknown) =>
      error instanceof ProviderError && !error.message.includes("private"),
  );

  assert.equal(received.length, 1);
});
