import assert from "node:assert/strict";
import { test } from "node:test";
import { createOpenAIProvider } from "../src/providers/openai.provider.js";
import { providerWithBudget } from "../src/budgets/execution/budget.provider.js";
import { budgetExecution, liveBudgetStore } from "./live-budget.fixtures.js";
import { completion, chatInput } from "./chat.fixtures.js";

test("the official SDK sends the enforced cap after admission and settles normalized usage", async () => {
  const fake = liveBudgetStore();
  const sdk = createOpenAIProvider({
    apiKey: "synthetic-key",
    model: "openai-model",
    fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body));

      assert.equal(fake.heldTokens(), 102n);
      assert.equal(body.max_completion_tokens, 2);
      assert.equal(body.max_tokens, undefined);
      return Response.json(completion);
    },
  });
  const result = await providerWithBudget(
    sdk,
    budgetExecution(sdk, fake),
  ).complete({ messages: chatInput.messages, max_completion_tokens: 2 });

  assert.equal(result.usage?.total_tokens, 12);
  assert.equal(fake.spentTokens(), 12n);
  assert.deepEqual([...fake.records.values()][0]?.settlement?.usage, {
    inputTokens: 10n,
    cachedInputTokens: 0n,
    outputTokens: 2n,
  });
});
