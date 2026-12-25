import assert from "node:assert/strict";
import { test } from "node:test";
import OpenAI from "openai";
import { ProviderError } from "../src/providers/provider-error.js";
import {
  chatFixture,
  chatInput,
  chunk,
  completion,
  fakeProvider,
} from "./chat.fixtures.js";

for (const includeUsage of [false, true]) {
  test(`chat SSE frames preserve chunks and honor include_usage=${includeUsage}`, async (t) => {
    const f = chatFixture();

    t.after(() => f.client.close());

    const response = await f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload: {
        ...chatInput,
        stream: true,
        stream_options: { include_usage: includeUsage },
      },
    });
    const events = response.body
      .trim()
      .split("\n\n")
      .map((line) => line.slice(6));

    assert.equal(response.statusCode, 200);
    assert.match(
      String(response.headers["content-type"]),
      /^text\/event-stream/,
    );
    assert.equal(response.headers["x-accel-buffering"], "no");
    assert.equal(events.pop(), "[DONE]");
    assert.equal(events.length, includeUsage ? 3 : 2);

    if (includeUsage) {
      assert.deepEqual(JSON.parse(events.at(-1)!).usage, completion.usage);
    } else {
      assert.ok(events.every((event) => JSON.parse(event).usage === null));
    }
  });
}

test("official SDK reads streamed tool arguments and opaque metadata through the gateway", async (t) => {
  const tool = {
    index: 0,
    id: "call-1",
    type: "function" as const,
    function: { name: "get_order", arguments: '{"id":' },
    extra_content: { google: { thought_signature: "opaque-fixture" } },
  };
  const f = chatFixture([
    fakeProvider({
      stream: async function* () {
        yield {
          ...chunk,
          choices: [
            { index: 0, delta: { tool_calls: [tool] }, finish_reason: null },
          ],
        };
        yield {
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
        };
      },
    }),
  ]);

  t.after(() => f.client.close());

  const sdk = new OpenAI({
    apiKey: f.key,
    baseURL: `${await f.client.baseURL()}/v1`,
    maxRetries: 0,
  });
  const response = await sdk.chat.completions.create({
    model: "auto",
    messages: [{ role: "user", content: "Check order" }],
    stream: true,
  });
  const events = [];

  for await (const event of response) {
    events.push(event);
  }

  assert.deepEqual(events[0]?.choices[0]?.delta.tool_calls?.[0], tool);
  assert.equal(events[1]?.choices[0]?.finish_reason, "tool_calls");
});

test("provider failure before first event retains a JSON error status", async (t) => {
  const f = chatFixture([
    fakeProvider({
      stream: async function* () {
        yield* [];
        throw new ProviderError("provider_timeout", true);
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

  assert.equal(response.statusCode, 504);
  assert.match(String(response.headers["content-type"]), /^application\/json/);
  assert.equal(response.json().error.code, "provider_timeout");
});

test("mid-stream failure emits a sanitized error without a success terminator or fallback", async (t) => {
  let fallbackCalls = 0;
  const f = chatFixture([
    fakeProvider({
      stream: async function* () {
        yield chunk;
        throw new Error("private@example.com");
      },
    }),
    fakeProvider({
      name: "gemini",
      model: "gemini-model",
      stream: async function* () {
        fallbackCalls += 1;
        yield chunk;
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
  assert.ok(response.body.includes('"code":"provider_error"'));
  assert.ok(!response.body.includes("private@example.com"));
  assert.ok(!response.body.includes("[DONE]"));
  assert.equal(fallbackCalls, 0);
});

test("empty upstream stream fails before committing SSE headers", async (t) => {
  const f = chatFixture([
    fakeProvider({
      stream: async function* () {
        yield* [];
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

  assert.equal(response.statusCode, 503);
  assert.equal(response.json().error.code, "provider_unavailable");
});

test("hidden usage-only chunks do not change an upfront failure into SSE", async (t) => {
  const f = chatFixture([
    fakeProvider({
      stream: async function* () {
        yield { ...chunk, choices: [], usage: completion.usage };
        throw new ProviderError("provider_timeout", true);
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

  assert.equal(response.statusCode, 504);
  assert.match(String(response.headers["content-type"]), /^application\/json/);
  assert.equal(response.json().error.code, "provider_timeout");
});
