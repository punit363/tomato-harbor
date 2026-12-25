import assert from "node:assert/strict";
import { test } from "node:test";
import { providerWithFallback } from "../src/services/fallback.service.js";
import { ProviderError } from "../src/providers/provider-error.js";
import {
  chatFixture,
  chatInput,
  chunk,
  completion,
  fakeProvider,
} from "./chat.fixtures.js";

test("SSE can fail over before the first chunk", async (t) => {
  const f = chatFixture([
    fakeProvider({
      stream: async function* () {
        yield* [];
        throw new ProviderError("provider_unavailable", true, 503);
      },
    }),
    fakeProvider({
      name: "gemini",
      model: "gemini-model",
      stream: async function* () {
        yield { ...chunk, model: "gemini-model" };
      },
    }),
  ]);

  t.after(() => f.client.close());

  const response = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload: { ...chatInput, stream: true },
  });

  assert.equal(response.statusCode, 200);
  assert.ok(response.body.includes('"model":"gemini-model"'));
  assert.ok(response.body.includes("[DONE]"));
});

for (const visible of [true, false]) {
  test(`retryable stream error after a ${visible ? "text" : "usage"} chunk never fails over`, async () => {
    let called = false;
    let closed = false;
    const provider = providerWithFallback(
      [
        fakeProvider({
          stream: async function* () {
            try {
              yield visible
                ? chunk
                : { ...chunk, choices: [], usage: completion.usage };
              throw new ProviderError("provider_unavailable", true, 503);
            } finally {
              closed = true;
            }
          },
        }),
        fakeProvider({
          name: "gemini",
          stream: async function* () {
            called = true;
            yield chunk;
          },
        }),
      ],
      "auto",
    )!;

    await assert.rejects(async () => {
      for await (const event of provider.stream({ messages: [] })) {
        assert.equal(event.id, chunk.id);
      }
    }, ProviderError);

    assert.equal(called, false);
    assert.equal(closed, true);
  });
}

test("empty streams use the next provider without producing partial output", async () => {
  const provider = providerWithFallback(
    [
      fakeProvider({
        stream: async function* () {
          yield* [];
        },
      }),
      fakeProvider({
        name: "gemini",
        stream: async function* () {
          yield chunk;
        },
      }),
    ],
    "auto",
  )!;
  const received = [];

  for await (const event of provider.stream({ messages: [] })) {
    received.push(event);
  }

  assert.deepEqual(received, [chunk]);
});
