import { randomUUID } from "node:crypto";
import type { BudgetStore, ReservationView } from "@tomato/database";
import { BudgetError } from "@tomato/database";
import { createPricingCatalog } from "../src/pricing/pricing-catalog.js";
import type { ModelLimits } from "../src/budgets/execution/model-limits.js";
import type { LLMProvider } from "../src/providers/provider.types.js";
import type { BudgetExecution } from "../src/budgets/execution/budget-attempt.js";

export const syntheticBudgetConfig = (
  providers: readonly Pick<LLMProvider, "name" | "model">[],
) => ({
  pricing: {
    label: "synthetic-live-budget",
    fx: {
      usdToInr: "80",
      asOf: "2026-12-26T00:00:00Z",
      sourceUrl: "https://example.com/synthetic-fx",
    },
    models: providers
      .filter(
        (item, index, all) =>
          all.findIndex(
            (other) => item.name === other.name && item.model === other.model,
          ) === index,
      )
      .map((provider) => ({
        provider: provider.name,
        model: provider.model,
        inputUsdPerMillion: "1",
        cachedInputUsdPerMillion: "0.5",
        outputUsdPerMillion: "2",
        sourceUrl: "https://example.com/synthetic-pricing",
      })),
  },
  limits: providers
    .filter(
      (item, index, all) =>
        all.findIndex(
          (other) => item.name === other.name && item.model === other.model,
        ) === index,
    )
    .map((provider) => ({
      provider: provider.name,
      model: provider.model,
      billingProfile: "flat_text_tokens_v1" as const,
      maxInputTokens: 100,
      maxOutputTokens: 2048,
      outputTokenParameter: "max_completion_tokens" as const,
    })),
});

// A fake atomic store for single-service component tests, never a production fallback.
export const liveBudgetStore = (
  tokenLimit: bigint | null = null,
  moneyLimit: bigint | null = null,
) => {
  const records = new Map<string, ReservationView>();
  let spentTokens = 0n;
  let spentMoney = 0n;
  const outstanding = () =>
    [...records.values()].filter(
      (record) => record.state === "reserved" || record.state === "uncertain",
    );
  const heldTokens = () =>
    outstanding().reduce((sum, value) => sum + value.tokens, 0n);
  const heldMoney = () =>
    outstanding().reduce((sum, value) => sum + value.nanorupees, 0n);
  const find = (team: string, id: string) => records.get(`${team}:${id}`);
  const required = (team: string, id: string) => {
    const value = find(team, id);

    if (!value) throw new BudgetError("budget_reservation_not_found");

    return value;
  };
  const store: BudgetStore = {
    get: async (teamId) => ({
      teamId,
      periodStart: new Date("2026-12-01Z"),
      limits: { tokens: tokenLimit, nanorupees: moneyLimit },
      spent: { tokens: spentTokens, nanorupees: spentMoney },
      held: { tokens: heldTokens(), nanorupees: heldMoney() },
      available: {
        tokens:
          tokenLimit === null ? null : tokenLimit - spentTokens - heldTokens(),
        nanorupees:
          moneyLimit === null ? null : moneyLimit - spentMoney - heldMoney(),
      },
    }),
    configure: async () => {
      throw new Error("Not used");
    },
    reserve: async (input) => {
      if (
        tokenLimit === 0n ||
        moneyLimit === 0n ||
        (tokenLimit !== null &&
          input.tokens > tokenLimit - spentTokens - heldTokens()) ||
        (moneyLimit !== null &&
          input.nanorupees > moneyLimit - spentMoney - heldMoney())
      )
        throw new BudgetError("budget_exhausted");

      const record: ReservationView = {
        ...structuredClone(input),
        periodStart: new Date("2026-12-01Z"),
        state: "reserved",
        settlement: null,
      };

      records.set(`${input.teamId}:${input.id}`, record);
      return record;
    },
    find: async (team, id) => find(team, id),
    settle: async (team, id, actual) => {
      const record = required(team, id);

      if (record.state !== "reserved" && record.state !== "uncertain")
        throw new BudgetError("budget_state_conflict");

      record.state = "settled";
      record.settlement = {
        ...actual,
        overrun:
          actual.tokens > record.tokens ||
          actual.nanorupees > record.nanorupees,
      };
      spentTokens += actual.tokens;
      spentMoney += actual.nanorupees;
      return record;
    },
    release: async (team, id) => {
      const record = required(team, id);

      if (record.state !== "reserved")
        throw new BudgetError("budget_state_conflict");

      record.state = "released";
      return record;
    },
    markUncertain: async (team, id) => {
      const record = required(team, id);

      if (record.state !== "reserved")
        throw new BudgetError("budget_state_conflict");

      record.state = "uncertain";
      return record;
    },
  };

  return {
    store,
    records,
    heldTokens,
    heldMoney,
    spentTokens: () => spentTokens,
    spentMoney: () => spentMoney,
  };
};

export const budgetExecution = (
  provider: LLMProvider,
  fake = liveBudgetStore(),
): BudgetExecution => {
  const config = syntheticBudgetConfig([provider]);

  return {
    store: fake.store,
    catalog: createPricingCatalog(config.pricing),
    limits: config.limits as ModelLimits,
    teamId: "2adf1ca1-a123-4234-9123-12abcdef5678",
    requestId: randomUUID(),
  };
};
