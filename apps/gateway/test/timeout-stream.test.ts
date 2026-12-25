import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";
import { providerWithTimeouts } from "../src/timeouts/timeout.provider.js";
import { providerWithRetry } from "../src/services/retry.service.js";
import { providerWithFallback } from "../src/services/fallback.service.js";
import {
  chunk,
  fakeProvider,
  chatFixture,
  chatInput,
} from "./chat.fixtures.js";
import {
  collect,
  isCancellation,
  isTimeout,
  never,
  sleep,
} from "./timeout.fixtures.js";

const request = { messages: [] };

test("first-chunk timeout aborts upstream and does not await stuck cleanup", async () => {
  let upstream: AbortSignal | undefined;
  let returns = 0;
  const provider = providerWithTimeouts(
    fakeProvider({
      stream: (_request, signal) => {
        upstream = signal;
        return {
          [Symbol.asyncIterator]: () => ({
            next: () => never<IteratorResult<ChatCompletionChunk>>(),
            return: () => {
              returns += 1;
              return never<IteratorResult<ChatCompletionChunk>>();
            },
          }),
        };
      },
    }),
    { firstResultMs: 10, idleMs: 10 },
  );

  await assert.rejects(collect(provider.stream(request)), isTimeout);

  assert.equal(upstream?.aborted, true);
  assert.equal(returns, 1);
});

test("first-chunk timeout retries then uses alternate provider", async () => {
  let attempts = 0;
  const primary = providerWithRetry(
    providerWithTimeouts(
      fakeProvider({
        stream: async function* () {
          attempts += 1;
          await never();
          yield chunk;
        },
      }),
      { firstResultMs: 5 },
    ),
    { wait: async () => undefined },
  );
  const provider = providerWithFallback(
    [primary, fakeProvider({ name: "gemini" })],
    "auto",
  )!;

  assert.equal((await collect(provider.stream(request))).length, 3);
  assert.equal(attempts, 2);
});

test("idle timeout after output never retries or switches provider", async () => {
  let attempts = 0;
  let alternates = 0;
  const primary = providerWithRetry(
    providerWithTimeouts(
      fakeProvider({
        stream: async function* () {
          attempts += 1;
          yield chunk;
          await never();
        },
      }),
      { firstResultMs: 10, idleMs: 10 },
    ),
    { wait: async () => undefined },
  );
  const provider = providerWithFallback(
    [
      primary,
      fakeProvider({
        name: "gemini",
        stream: async function* () {
          alternates += 1;
          yield chunk;
        },
      }),
    ],
    "auto",
  )!;
  const received: ChatCompletionChunk[] = [];

  await assert.rejects(async () => {
    for await (const event of provider.stream(request)) received.push(event);
  }, isTimeout);

  assert.equal(received.length, 1);
  assert.equal(attempts, 1);
  assert.equal(alternates, 0);
});

test("active streams outlive establishment deadline; downstream pauses do not spend idle allowance", async () => {
  const attempt = providerWithTimeouts(fakeProvider(), {
    firstResultMs: 10,
    idleMs: 10,
  });
  const provider = providerWithTimeouts(attempt, { firstResultMs: 10 });
  const source = provider.stream(request)[Symbol.asyncIterator]();

  assert.equal((await source.next()).done, false);

  await sleep(30);

  assert.equal((await source.next()).done, false);
  assert.equal((await source.next()).value?.choices.length, 0);
  assert.equal((await source.next()).done, true);
});

test("each upstream chunk renews the idle allowance", async () => {
  const provider = providerWithTimeouts(
    fakeProvider({
      stream: async function* () {
        yield chunk;

        for (let index = 0; index < 4; index += 1) {
          await sleep(5);
          yield chunk;
        }
      },
    }),
    { firstResultMs: 10, idleMs: 30 },
  );

  assert.equal((await collect(provider.stream(request))).length, 5);
});

test("consumer exit aborts transport and invokes iterator cleanup", async () => {
  let upstream: AbortSignal | undefined;
  let cleaned = false;
  const provider = providerWithTimeouts(
    fakeProvider({
      stream: async function* (_request, signal) {
        upstream = signal;

        try {
          yield chunk;
          yield chunk;
        } finally {
          cleaned = true;
        }
      },
    }),
    { firstResultMs: 10, idleMs: 10 },
  );

  for await (const event of provider.stream(request)) {
    assert.equal(event, chunk);
    break;
  }

  await sleep(0);

  assert.equal(upstream?.aborted, true);
  assert.equal(cleaned, true);
});

test("HTTP idle failure returns an SSE error without DONE or fallback", async (t) => {
  const provider = providerWithTimeouts(
    fakeProvider({
      stream: async function* () {
        yield chunk;
        await never();
      },
    }),
    { firstResultMs: 10, idleMs: 10 },
  );
  const f = chatFixture([provider]);

  t.after(() => f.client.close());

  const response = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload: { ...chatInput, stream: true },
  });

  assert.equal(response.statusCode, 200);
  assert.match(response.headers["content-type"]!, /text\/event-stream/);
  assert.match(response.body, /Hello/);
  assert.match(response.body, /provider_timeout/);
  assert.doesNotMatch(response.body, /\[DONE\]/);
});

test("HTTP exhausted pre-output timeout returns sanitized 504 JSON", async (t) => {
  const provider = providerWithTimeouts(
    fakeProvider({ complete: async () => never() }),
    { firstResultMs: 5 },
  );
  const f = chatFixture([provider]);

  t.after(() => f.client.close());

  const response = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload: chatInput,
  });

  assert.equal(response.statusCode, 504);
  assert.equal(response.json().error.code, "provider_timeout");
  assert.doesNotMatch(response.body, /AbortError|stack|apiKey/);
});

test("shared streaming deadline interrupts pre-output retry backoff", async () => {
  let attempts = 0;
  const primary = providerWithRetry(
    providerWithTimeouts(
      fakeProvider({
        stream: async function* () {
          attempts += 1;
          await never();
          yield chunk;
        },
      }),
      { firstResultMs: 5 },
    ),
  );
  const provider = providerWithTimeouts(primary, { firstResultMs: 30 });

  await assert.rejects(collect(provider.stream(request)), isTimeout);
  await sleep(20);

  assert.equal(attempts, 1);
});

test("usage-only chunks commit the attempt before an idle timeout", async () => {
  let attempts = 0;
  const provider = providerWithRetry(
    providerWithTimeouts(
      fakeProvider({
        stream: async function* () {
          attempts += 1;
          yield { ...chunk, choices: [] };
          await never();
        },
      }),
      { firstResultMs: 10, idleMs: 10 },
    ),
    { wait: async () => undefined },
  );

  await assert.rejects(collect(provider.stream(request)), isTimeout);

  assert.equal(attempts, 1);
});

test("caller disconnect cancels a pending stream read", async () => {
  const controller = new AbortController();
  const provider = providerWithTimeouts(
    fakeProvider({
      stream: async function* () {
        await never();
        yield chunk;
      },
    }),
    { firstResultMs: 1000 },
  );
  const result = collect(provider.stream(request, controller.signal));

  await sleep(0);
  controller.abort();

  await assert.rejects(result, isCancellation);
});
