import assert from "node:assert/strict";
import { test } from "node:test";
import { chatFixture, fakeProvider, completion } from "./chat.fixtures.js";
import { liveBudgetStore } from "./live-budget.fixtures.js";
import { ProviderError } from "../src/providers/provider-error.js";

const headers = {
  "x-tomato-eval": "pinned",
  "x-tomato-eval-provider": "openai",
};
const payload = {
  model: "openai-model",
  messages: [{ role: "user", content: "Synthetic case" }],
};

test("pinned evaluation never switches models and unknown usage remains unpriced", async (t) => {
  let alternateCalls = 0;
  let calls = 0;
  const f = chatFixture([
    fakeProvider({
      complete: async () => {
        calls += 1;
        throw new ProviderError("provider_error", true, 500);
      },
    }),
    fakeProvider({
      name: "gemini",
      model: "gemini-model",
      complete: async () => {
        alternateCalls += 1;
        return completion;
      },
    }),
  ]);

  t.after(() => f.client.close());

  const response = await f.client.request({
    url: "/v1/chat/completions",
    method: "POST",
    headers: { ...f.headers, ...headers },
    payload,
  });

  assert.ok(response.statusCode >= 500);
  assert.ok(calls >= 1);
  assert.equal(alternateCalls, 0);
  assert.equal(response.headers["x-tomato-eval-cost-status"], "uncertain");
  assert.equal(response.headers["x-tomato-eval-cost-nanorupees"], undefined);
});

test("confirmed evaluation cost includes the repair and does not depend on trace persistence", async (t) => {
  let calls = 0;
  const budget = liveBudgetStore();
  const provider = fakeProvider({
    complete: async () => {
      calls += 1;

      return {
        ...completion,
        usage: {
          prompt_tokens: calls * 10,
          completion_tokens: 2,
          total_tokens: calls * 10 + 2,
        },
        choices: [
          {
            ...completion.choices[0]!,
            message: {
              role: "assistant",
              refusal: null,
              content: calls === 1 ? '{"ok":"wrong type"}' : '{"ok":true}',
            },
          },
        ],
      };
    },
  });
  const f = chatFixture(
    [provider],
    false,
    undefined,
    undefined,
    60,
    budget.store,
    undefined,
    {
      emit: () => {
        throw new Error("Trace unavailable");
      },
    },
  );

  t.after(() => f.client.close());

  const response = await f.client.request({
    url: "/v1/chat/completions",
    method: "POST",
    headers: { ...f.headers, ...headers },
    payload: {
      ...payload,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "test",
          schema: {
            type: "object",
            required: ["ok"],
            properties: { ok: { type: "boolean" } },
            additionalProperties: false,
          },
        },
      },
    },
  });

  assert.equal(response.statusCode, 200);
  assert.equal(calls, 2);
  assert.equal(budget.records.size, 2);
  assert.equal(response.headers["x-tomato-eval-cost-status"], "confirmed");
  assert.equal(
    response.headers["x-tomato-eval-cost-nanorupees"],
    budget.spentMoney().toString(),
  );
  assert.equal(response.headers["x-tomato-cache"], "BYPASS");
  assert.equal(response.headers["x-tomato-fallback"], "false");
});

test("pinned requests require an explicit eligible target, reject streaming and keep budget admission", async (t) => {
  let calls = 0;
  const budget = liveBudgetStore(0n);
  const f = chatFixture(
    [
      fakeProvider({
        complete: async () => {
          calls += 1;
          return completion;
        },
      }),
    ],
    false,
    undefined,
    undefined,
    60,
    budget.store,
  );

  t.after(() => f.client.close());

  for (const input of [
    { ...payload, model: "auto" },
    { ...payload, stream: true },
  ]) {
    assert.equal(
      (
        await f.client.request({
          url: "/v1/chat/completions",
          method: "POST",
          headers: { ...f.headers, ...headers },
          payload: input,
        })
      ).statusCode,
      400,
    );
  }

  const rejected = await f.client.request({
    url: "/v1/chat/completions",
    method: "POST",
    headers: { ...f.headers, ...headers },
    payload,
  });

  assert.equal(rejected.statusCode, 429);
  assert.equal(calls, 0);
  assert.equal(budget.records.size, 0);
});
