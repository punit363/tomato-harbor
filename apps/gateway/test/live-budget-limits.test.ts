import assert from "node:assert/strict";
import { test } from "node:test";
import { planBudgetAttempt } from "../src/budgets/execution/model-limits.js";
import { BudgetExecutionError } from "../src/budgets/execution/budget-execution-error.js";
import { readConfig } from "../src/config.js";
import {
  budgetExecution,
  syntheticBudgetConfig,
} from "./live-budget.fixtures.js";
import { chatInput, fakeProvider } from "./chat.fixtures.js";

const provider = fakeProvider();
const context = budgetExecution(provider);
const unsupported = (error: unknown) =>
  error instanceof BudgetExecutionError &&
  error.code === "budget_request_unsupported";

test("plan reserves the full verified input ceiling uncached and sets an explicit output cap", () => {
  const plan = planBudgetAttempt(
    provider,
    chatInput,
    context.catalog,
    context.limits,
  );

  assert.deepEqual(plan.bounds, {
    provider: "openai",
    model: "openai-model",
    inputTokens: 100,
    cachedInputTokens: 0,
    outputTokens: 2048,
  });
  assert.equal(plan.request.max_completion_tokens, 2048);
  assert.equal(chatInput.messages[0]?.content, "Hello");
  assert.equal("max_completion_tokens" in chatInput, false);
});

test("client caps are preserved within the ceiling and translated to the verified parameter", () => {
  const limits = context.limits!.map((limit) => ({
    ...limit,
    maxOutputTokens: 50,
    outputTokenParameter: "max_tokens" as const,
  }));
  const plan = planBudgetAttempt(
    provider,
    { messages: chatInput.messages, max_completion_tokens: 20 },
    context.catalog,
    limits,
  );

  assert.equal(plan.request.max_tokens, 20);
  assert.equal(plan.request.max_completion_tokens, undefined);
  assert.equal(plan.bounds.outputTokens, 20);
  assert.equal(
    planBudgetAttempt(provider, chatInput, context.catalog, limits).bounds
      .outputTokens,
    50,
  );
});

for (const request of [
  { ...chatInput, n: 2 },
  {
    ...chatInput,
    tools: [
      {
        type: "function" as const,
        function: { name: "test" },
        extra_billing_mode: true,
      },
    ],
  },
  { ...chatInput, max_tokens: 10, max_completion_tokens: 10 },
  { ...chatInput, max_completion_tokens: 2049 },
  {
    messages: [
      {
        role: "user" as const,
        content: [
          {
            type: "image_url" as const,
            image_url: { url: "https://example.com/image" },
          },
        ],
      },
    ],
  },
  {
    messages: [
      { role: "user" as const, content: "Hello", audio: { data: "private" } },
    ],
  },
]) {
  test(`unsupported profile ${JSON.stringify(request)} fails before admission`, () => {
    assert.throws(
      () =>
        planBudgetAttempt(provider, request, context.catalog, context.limits),
      unsupported,
    );
  });
}

test("missing model pricing or verified ceiling never defaults to an estimate", () => {
  assert.throws(
    () => planBudgetAttempt(provider, chatInput),
    (error: unknown) =>
      error instanceof BudgetExecutionError &&
      error.code === "budget_model_not_configured",
  );
  assert.throws(
    () => planBudgetAttempt(provider, chatInput, context.catalog, []),
    BudgetExecutionError,
  );
});

test("text tools retain supported opaque Gemini signature metadata", () => {
  const request = {
    messages: [
      {
        role: "assistant" as const,
        content: null,
        tool_calls: [
          {
            id: "call-1",
            type: "function" as const,
            function: { name: "get_order", arguments: "{}" },
            extra_content: {
              google: { thought_signature: "synthetic-signature" },
            },
          },
        ],
      },
    ],
  };
  const plan = planBudgetAttempt(
    provider,
    request,
    context.catalog,
    context.limits,
  );

  assert.deepEqual(plan.request.messages, request.messages);
});

test("model ceiling configuration rejects malformed, duplicated or unsafe values without echo", () => {
  const valid = syntheticBudgetConfig([provider]).limits;

  for (const input of [
    "private-json{",
    JSON.stringify([]),
    JSON.stringify([valid[0], valid[0]]),
    JSON.stringify([{ ...valid[0], maxInputTokens: -1 }]),
    JSON.stringify([{ ...valid[0], maxInputTokens: Number.MAX_SAFE_INTEGER }]),
    JSON.stringify([{ ...valid[0], outputTokenParameter: "unverified" }]),
  ]) {
    assert.throws(() => readConfig({ BUDGET_MODEL_LIMITS_JSON: input }), {
      message: "Invalid gateway configuration fields: BUDGET_MODEL_LIMITS_JSON",
    });
  }

  assert.equal(
    readConfig({ BUDGET_MODEL_LIMITS_JSON: JSON.stringify(valid) })
      .BUDGET_MODEL_LIMITS_JSON?.length,
    1,
  );
});
