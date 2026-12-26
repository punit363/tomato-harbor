import assert from "node:assert/strict";
import { test } from "node:test";
import OpenAI from "openai";
import {
  chatFixture,
  chatInput,
  completion,
  fakeProvider,
} from "./chat.fixtures.js";

for (const requested of [
  "auto",
  "unknown-model",
  "openai-model",
  "gemini-model",
]) {
  test(`chat selects configured provider for ${requested}`, async (t) => {
    const calls: string[] = [];
    const providers = [
      fakeProvider({
        complete: async (input) => {
          calls.push("openai");
          assert.deepEqual(input, {
            messages: chatInput.messages,
            max_completion_tokens: 2048,
          });
          return completion;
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
    ];
    const f = chatFixture(providers);

    t.after(() => f.client.close());

    const response = await f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload: { ...chatInput, model: requested },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(calls, [
      requested === "gemini-model" ? "gemini" : "openai",
    ]);
    assert.deepEqual(response.json().usage, completion.usage);
    assert.equal(response.headers["cache-control"], "no-store");
  });
}

test("official OpenAI SDK can complete a request against the isolated gateway", async (t) => {
  const f = chatFixture();

  t.after(() => f.client.close());

  const sdk = new OpenAI({
    apiKey: f.key,
    baseURL: `${await f.client.baseURL()}/v1`,
    maxRetries: 0,
  });
  const response = await sdk.chat.completions.create({
    model: "auto",
    messages: [{ role: "user", content: "Hello" }],
  });

  assert.deepEqual(response, completion);
});

test("tool metadata and structured-output options reach the provider unchanged", async (t) => {
  const tool = {
    id: "call-1",
    type: "function",
    function: { name: "get_order", arguments: "{}" },
    extra_content: { google: { thought_signature: "opaque-fixture" } },
  };
  const payload = {
    ...chatInput,
    messages: [
      ...chatInput.messages,
      { role: "assistant", content: null, tool_calls: [tool] },
      { role: "tool", tool_call_id: "call-1", content: "Found" },
    ],
    tools: [
      {
        type: "function",
        function: { name: "get_order", parameters: { type: "object" } },
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "decision",
        schema: { type: "object" },
        strict: true,
      },
    },
  };
  const f = chatFixture([
    fakeProvider({
      complete: async (input) => {
        const { model: _model, ...expected } = payload;

        assert.equal(_model, "auto");
        assert.deepEqual(input, { ...expected, max_completion_tokens: 2048 });

        return {
          ...completion,
          choices: [
            {
              ...completion.choices[0]!,
              message: { ...completion.choices[0]!.message, content: "{}" },
            },
          ],
        };
      },
    }),
  ]);

  t.after(() => f.client.close());

  const response = await f.client.request({
    method: "POST",
    url: "/v1/chat/completions",
    headers: f.headers,
    payload,
  });

  assert.equal(response.statusCode, 200);
});
