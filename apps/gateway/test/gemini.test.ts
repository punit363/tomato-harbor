import type { ProviderFetch } from "../src/providers/provider.types.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createConfiguredGeminiProvider,
  createGeminiProvider,
} from "../src/providers/gemini.provider.js";
import { createOpenAIProvider } from "../src/providers/openai.provider.js";
import {
  geminiOptions,
  geminiCompletion,
  geminiRequest,
  geminiToolCall,
} from "./gemini.fixtures.js";

const endpoint =
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

test("Gemini uses the fixed Google endpoint, its key/model, tools and schema", async () => {
  const tools = [
    {
      type: "function" as const,
      function: { name: "get_order", parameters: { type: "object" } },
    },
  ];
  const response_format = {
    type: "json_schema" as const,
    json_schema: { name: "decision", schema: { type: "object" } },
  };
  const provider = createGeminiProvider({
    ...geminiOptions,
    fetch: async (url, init) => {
      assert.equal(String(url), endpoint);
      assert.equal(
        new Headers(init?.headers).get("authorization"),
        `Bearer ${geminiOptions.apiKey}`,
      );
      assert.deepEqual(JSON.parse(String(init?.body)), {
        ...geminiRequest,
        tools,
        response_format,
        model: geminiOptions.model,
        stream: false,
      });

      return Response.json(geminiCompletion);
    },
  });

  const result = await provider.complete({
    ...geminiRequest,
    tools,
    response_format,
  });

  assert.equal(provider.name, "gemini");
  assert.equal(provider.model, geminiOptions.model);
  assert.deepEqual(result, geminiCompletion);
});

test("Gemini tool response and opaque signature metadata survive a full conversation round trip", async () => {
  let calls = 0;
  const provider = createGeminiProvider({
    ...geminiOptions,
    fetch: async (_url, init) => {
      calls += 1;

      if (calls === 2) {
        const body = JSON.parse(String(init?.body));

        assert.deepEqual(body.messages[1].tool_calls[0], geminiToolCall);
        assert.deepEqual(body.messages[2], {
          role: "tool",
          tool_call_id: geminiToolCall.id,
          content: "Order found",
        });
      }

      return Response.json(geminiCompletion);
    },
  });
  const first = await provider.complete(geminiRequest);
  const assistant = first.choices[0]?.message;

  assert.ok(assistant);

  await provider.complete({
    messages: [
      ...geminiRequest.messages,
      assistant,
      { role: "tool", tool_call_id: geminiToolCall.id, content: "Order found" },
    ],
  });

  assert.equal(calls, 2);
});

test("Gemini missing usage remains unknown rather than fabricated as zero", async () => {
  const withoutUsage = { ...geminiCompletion, usage: undefined };
  const provider = createGeminiProvider({
    ...geminiOptions,
    fetch: async () => Response.json(withoutUsage),
  });
  const result = await provider.complete(geminiRequest);

  assert.equal(result.usage, undefined);
});

test("Gemini configuration is optional and never selects a default model", () => {
  assert.equal(createConfiguredGeminiProvider({}), undefined);
  assert.equal(
    createConfiguredGeminiProvider({ GEMINI_API_KEY: geminiOptions.apiKey }),
    undefined,
  );
  assert.equal(
    createConfiguredGeminiProvider({ GEMINI_MODEL: geminiOptions.model }),
    undefined,
  );
  assert.throws(
    () => createGeminiProvider({ ...geminiOptions, apiKey: " " }),
    /must be configured/,
  );
  assert.throws(
    () => createGeminiProvider({ ...geminiOptions, model: " " }),
    /must be configured/,
  );

  const provider = createConfiguredGeminiProvider({
    GEMINI_API_KEY: geminiOptions.apiKey,
    GEMINI_MODEL: geminiOptions.model,
  });

  assert.equal(provider?.name, "gemini");
  assert.equal(provider?.model, geminiOptions.model);
});

test("independent OpenAI and Gemini clients never share credentials or model state", async () => {
  const calls: string[] = [];
  const makeFetch =
    (expectedURL: string, key: string, model: string): ProviderFetch =>
    async (url, init) => {
      const body = JSON.parse(String(init?.body));

      assert.equal(String(url), expectedURL);
      assert.equal(
        new Headers(init?.headers).get("authorization"),
        `Bearer ${key}`,
      );
      assert.equal(body.model, model);
      calls.push(model);

      return Response.json(geminiCompletion);
    };

  const openai = createOpenAIProvider({
    apiKey: "synthetic-openai-key",
    model: "configured-openai-model",
    fetch: makeFetch(
      "https://api.openai.com/v1/chat/completions",
      "synthetic-openai-key",
      "configured-openai-model",
    ),
  });
  const gemini = createGeminiProvider({
    ...geminiOptions,
    fetch: makeFetch(endpoint, geminiOptions.apiKey, geminiOptions.model),
  });

  await Promise.all([
    openai.complete(geminiRequest),
    gemini.complete(geminiRequest),
  ]);

  assert.deepEqual(
    calls.sort(),
    [geminiOptions.model, "configured-openai-model"].sort(),
  );
});
