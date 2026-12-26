import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { providerWithBudget } from "../src/budgets/execution/budget.provider.js";
import { BudgetExecutionError } from "../src/budgets/execution/budget-execution-error.js";
import { providerWithRetry } from "../src/services/retry.service.js";
import { providerWithFallback } from "../src/services/fallback.service.js";
import { providerWithCircuit } from "../src/breaker/circuit.provider.js";
import { providerWithTimeouts } from "../src/timeouts/timeout.provider.js";
import { ProviderError } from "../src/providers/provider-error.js";
import {
  budgetExecution,
  liveBudgetStore,
  syntheticBudgetConfig,
} from "./live-budget.fixtures.js";
import { createPricingCatalog } from "../src/pricing/pricing-catalog.js";
import { chatInput, completion, fakeProvider } from "./chat.fixtures.js";

const request = { messages: chatInput.messages, max_completion_tokens: 2 };

test("normal completion reserves ceiling, settles actual usage and releases surplus", async () => {
  const fake = liveBudgetStore();
  const provider = fakeProvider({
    complete: async (input) => {
      assert.equal(fake.heldTokens(), 102n);
      assert.equal(input.max_completion_tokens, 2);
      return completion;
    },
  });

  assert.equal(
    await providerWithBudget(
      provider,
      budgetExecution(provider, fake),
    ).complete(request),
    completion,
  );
  assert.equal(fake.heldTokens(), 0n);
  assert.equal(fake.spentTokens(), 12n);
  assert.equal(fake.spentMoney(), 1120000n);
  assert.equal([...fake.records.values()][0]?.state, "settled");
});

test("each exhausted attempt and alternate provider has its own reservation", async () => {
  const fake = liveBudgetStore();
  let calls = 0;
  const first = fakeProvider({
    complete: async () => {
      calls += 1;
      throw new ProviderError("provider_unavailable", true);
    },
  });
  const second = fakeProvider({
    name: "gemini",
    model: "gemini-model",
    complete: async () => {
      calls += 1;
      return completion;
    },
  });
  const config = syntheticBudgetConfig([first, second]);
  const context = {
    ...budgetExecution(first, fake),
    catalog: createPricingCatalog(config.pricing),
    limits: config.limits,
  };
  const providers = [first, second].map((provider) =>
    providerWithRetry(providerWithBudget(provider, context), {
      wait: async () => undefined,
    }),
  );

  assert.equal(
    await providerWithFallback(providers, "auto")!.complete(request),
    completion,
  );
  assert.equal(calls, 3);
  assert.equal(fake.records.size, 3);
  assert.equal(
    [...fake.records.values()].filter((record) => record.state === "uncertain")
      .length,
    2,
  );
  assert.equal(fake.heldTokens(), 204n);
  assert.equal(fake.spentTokens(), 12n);
});

test("budget exhaustion is terminal and neutral to circuit health", async () => {
  const fake = liveBudgetStore(0n);
  let calls = 0;
  const outcomes: string[] = [];
  const original = fakeProvider({
    complete: async () => {
      calls += 1;
      return completion;
    },
  });
  const protectedProvider = providerWithCircuit(
    providerWithBudget(original, budgetExecution(original, fake)),
    {
      acquire: async () => ({ epoch: "fixture", probe: "" }),
      settle: async (_key, _permit, outcome) => {
        outcomes.push(outcome);
      },
    },
  );
  const provider = providerWithFallback(
    [
      protectedProvider,
      fakeProvider({
        name: "gemini",
        complete: async () => {
          calls += 1;
          return completion;
        },
      }),
    ],
    "auto",
  )!;

  await assert.rejects(
    provider.complete(request),
    (error: unknown) =>
      error instanceof BudgetExecutionError && error.status === 429,
  );

  assert.equal(calls, 0);
  assert.deepEqual(outcomes, ["neutral"]);
});

test("settlement failure retains a hold without replaying a successful provider result", async () => {
  const fake = liveBudgetStore();
  let calls = 0;
  const original = fakeProvider({
    complete: async () => {
      calls += 1;
      return completion;
    },
  });
  const store = {
    ...fake.store,
    settle: async (): Promise<never> => {
      throw new Error("private database details");
    },
  };
  const provider = providerWithRetry(
    providerWithBudget(original, { ...budgetExecution(original, fake), store }),
    { wait: async () => undefined },
  );

  assert.equal(await provider.complete(request), completion);
  assert.equal(calls, 1);
  assert.equal([...fake.records.values()][0]?.state, "uncertain");
  assert.equal(fake.heldTokens(), 102n);
});

test("missing usage does not turn a successful completion into a free request", async () => {
  const fake = liveBudgetStore();
  const original = fakeProvider({
    complete: async () => ({ ...completion, usage: undefined }),
  });

  await providerWithBudget(original, budgetExecution(original, fake)).complete(
    request,
  );

  assert.equal(fake.spentTokens(), 0n);
  assert.equal(fake.heldTokens(), 102n);
  assert.equal([...fake.records.values()][0]?.state, "uncertain");
});

test("cancellation after reservation but before dispatch releases known unused capacity", async () => {
  const fake = liveBudgetStore();
  const controller = new AbortController();
  let calls = 0;
  const original = fakeProvider({
    complete: async () => {
      calls += 1;
      return completion;
    },
  });
  const store = {
    ...fake.store,
    reserve: async (input: Parameters<typeof fake.store.reserve>[0]) => {
      const result = await fake.store.reserve(input);

      controller.abort();
      return result;
    },
  };

  await assert.rejects(
    providerWithBudget(original, {
      ...budgetExecution(original, fake),
      store,
    }).complete(request, controller.signal),
  );

  assert.equal(calls, 0);
  assert.equal(fake.heldTokens(), 0n);
  assert.equal([...fake.records.values()][0]?.state, "released");
});

test("pre-cancelled requests never create a hold", async () => {
  const fake = liveBudgetStore();
  const controller = new AbortController();
  const original = fakeProvider();

  controller.abort();

  await assert.rejects(
    providerWithBudget(original, budgetExecution(original, fake)).complete(
      request,
      controller.signal,
    ),
  );

  assert.equal(fake.records.size, 0);
});

test("a commit whose reply is lost is cleaned up without dispatching upstream", async () => {
  const fake = liveBudgetStore();
  let calls = 0;
  const original = fakeProvider({
    complete: async () => {
      calls += 1;
      return completion;
    },
  });
  const store = {
    ...fake.store,
    reserve: async (
      input: Parameters<typeof fake.store.reserve>[0],
    ): Promise<never> => {
      await fake.store.reserve(input);
      throw new Error("lost reservation reply");
    },
  };

  await assert.rejects(
    providerWithBudget(original, {
      ...budgetExecution(original, fake),
      store,
    }).complete(request),
    BudgetExecutionError,
  );

  assert.equal(calls, 0);
  assert.equal(fake.heldTokens(), 0n);
});

test("stalled upstream work is bounded and the attempt remains held as uncertain", async () => {
  const fake = liveBudgetStore();
  const original = fakeProvider({
    complete: async () => new Promise(() => undefined),
  });
  const timed = providerWithTimeouts(original, { firstResultMs: 5 });

  await assert.rejects(
    providerWithBudget(timed, budgetExecution(original, fake)).complete(
      request,
    ),
    (error: unknown) =>
      error instanceof ProviderError && error.code === "provider_timeout",
  );
  await sleep(0);

  assert.equal([...fake.records.values()][0]?.state, "uncertain");
});

test("a reservation committing after the establishment deadline is released without SDK execution", async () => {
  const fake = liveBudgetStore();
  let calls = 0;
  const original = fakeProvider({
    complete: async () => {
      calls += 1;
      return completion;
    },
  });
  const store = {
    ...fake.store,
    reserve: async (input: Parameters<typeof fake.store.reserve>[0]) => {
      await sleep(20);
      return fake.store.reserve(input);
    },
  };
  const admitted = providerWithBudget(original, {
    ...budgetExecution(original, fake),
    store,
  });

  await assert.rejects(
    providerWithTimeouts(admitted, { firstResultMs: 5 }).complete(request),
  );
  await sleep(50);

  assert.equal(calls, 0);
  assert.equal(fake.heldTokens(), 0n);
  assert.equal([...fake.records.values()][0]?.state, "released");
});

test("explicit confirmed reconciliation resolves an uncertain hold with its pinned rates", async () => {
  const fake = liveBudgetStore();
  const original = fakeProvider({
    complete: async () => ({ ...completion, usage: undefined }),
  });
  const context = budgetExecution(original, fake);

  await providerWithBudget(original, context).complete(request);

  const reservation = [...fake.records.values()][0]!;
  const { createBudgetAccounting } =
    await import("../src/budgets/budget-accounting.service.js");

  await createBudgetAccounting(fake.store, context.catalog!).settle(
    context.teamId,
    reservation.id,
    {
      provider: original.name,
      model: original.model,
      inputTokens: 10,
      cachedInputTokens: 0,
      outputTokens: 2,
    },
  );

  assert.equal(reservation.state, "settled");
  assert.equal(fake.heldTokens(), 0n);
  assert.equal(fake.spentTokens(), 12n);
});
