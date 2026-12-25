import assert from "node:assert/strict";
import { test } from "node:test";
import { providerWithRetry } from "../src/services/retry.service.js";
import { ProviderError } from "../src/providers/provider-error.js";
import { chunk, completion, fakeProvider } from "./chat.fixtures.js";

const request = { messages: [] };
const failure = new ProviderError("provider_timeout", true);

test("upfront stream failure closes the iterator before retrying", async () => {
  let calls = 0;
  const order: string[] = [];
  const provider = providerWithRetry(
    fakeProvider({
      stream: async function* () {
        calls += 1;

        try {
          if (calls === 1) throw failure;

          yield chunk;
        } finally {
          order.push("closed");
        }
      },
    }),
    {
      wait: async () => {
        order.push("wait");
      },
    },
  );
  const received = [];

  for await (const event of provider.stream(request)) received.push(event);

  assert.equal(calls, 2);
  assert.deepEqual(received, [chunk]);
  assert.deepEqual(order, ["closed", "wait", "closed"]);
});

for (const visible of [true, false]) {
  test(`no retry after ${visible ? "text" : "usage-only"} chunk`, async () => {
    let calls = 0;
    const provider = providerWithRetry(
      fakeProvider({
        stream: async function* () {
          calls += 1;
          yield visible
            ? chunk
            : { ...chunk, choices: [], usage: completion.usage };
          throw failure;
        },
      }),
      { wait: async () => assert.fail("must not wait") },
    );

    await assert.rejects(
      async () => {
        for await (const event of provider.stream(request))
          assert.equal(event.id, chunk.id);
      },
      (error) => error === failure,
    );

    assert.equal(calls, 1);
  });
}

test("empty streams are retried once then reported unavailable", async () => {
  let calls = 0;
  const provider = providerWithRetry(
    fakeProvider({
      stream: async function* () {
        calls += 1;
        yield* [];
      },
    }),
    { wait: async () => undefined },
  );

  await assert.rejects(
    async () => {
      for await (const event of provider.stream(request)) assert.fail(event.id);
    },
    (error: unknown) =>
      error instanceof ProviderError && error.code === "provider_unavailable",
  );

  assert.equal(calls, 2);
});

test("consumer early exit closes the iterator without retry", async () => {
  let closed = false;
  const provider = providerWithRetry(
    fakeProvider({
      stream: async function* () {
        try {
          yield chunk;
          yield chunk;
        } finally {
          closed = true;
        }
      },
    }),
    { wait: async () => assert.fail("must not retry") },
  );

  for await (const event of provider.stream(request)) {
    assert.equal(event.id, chunk.id);
    break;
  }

  assert.equal(closed, true);
});

test("abort during stream backoff stops before the second attempt", async () => {
  const controller = new AbortController();
  let calls = 0;
  const provider = providerWithRetry(
    fakeProvider({
      stream: async function* () {
        calls += 1;
        yield* [];
        throw failure;
      },
    }),
    {
      wait: async () => {
        controller.abort();
      },
    },
  );

  await assert.rejects(async () => {
    for await (const event of provider.stream(request, controller.signal))
      assert.fail(event.id);
  });

  assert.equal(calls, 1);
});
