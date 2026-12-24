import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createConfiguredOpenAIProvider,
  createOpenAIProvider,
} from "../src/providers/openai.provider.js";
import { completion, request } from "./openai.fixtures.js";

const options = { apiKey: "synthetic-key", model: "configured-model" };

test("OpenAI SDK sends configured model, tool history and schema; preserves completion and usage", async () => {
  const messages = [
    ...request.messages,
    {
      role: "assistant" as const,
      content: null,
      tool_calls: [
        {
          id: "call-0",
          type: "function" as const,
          function: { name: "get_order", arguments: "{}" },
        },
      ],
    },
    { role: "tool" as const, tool_call_id: "call-0", content: "Found" },
  ];
  const tools = [
    {
      type: "function" as const,
      function: { name: "get_order", parameters: { type: "object" } },
    },
  ];
  const response_format = {
    type: "json_schema" as const,
    json_schema: { name: "result", schema: { type: "object" } },
  };
  const provider = createOpenAIProvider({
    ...options,
    fetch: async (url, init) => {
      assert.equal(String(url), "https://api.openai.com/v1/chat/completions");
      assert.equal(
        new Headers(init?.headers).get("authorization"),
        "Bearer synthetic-key",
      );
      assert.deepEqual(JSON.parse(String(init?.body)), {
        messages,
        tools,
        response_format,
        model: options.model,
        stream: false,
      });

      return Response.json(completion);
    },
  });

  const result = await provider.complete({ messages, tools, response_format });

  assert.equal(provider.name, "openai");
  assert.equal(provider.model, options.model);
  assert.deepEqual(result, completion);
});

test("OpenAI configuration does not create an incomplete provider or select a default model", () => {
  assert.equal(createConfiguredOpenAIProvider({}), undefined);
  assert.equal(
    createConfiguredOpenAIProvider({ OPENAI_API_KEY: "synthetic-key" }),
    undefined,
  );
  assert.equal(
    createConfiguredOpenAIProvider({ OPENAI_MODEL: "configured-model" }),
    undefined,
  );
  assert.throws(
    () => createOpenAIProvider({ ...options, apiKey: " " }),
    /must be configured/,
  );
  assert.throws(
    () => createOpenAIProvider({ ...options, model: " " }),
    /must be configured/,
  );

  const provider = createConfiguredOpenAIProvider({
    OPENAI_API_KEY: options.apiKey,
    OPENAI_MODEL: options.model,
  });

  assert.equal(provider?.model, options.model);
});
