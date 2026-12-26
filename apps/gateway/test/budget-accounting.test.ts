import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReservationInput, ReservationView } from "@tomato/database";
import { createBudgetAccounting } from "../src/budgets/budget-accounting.service.js";
import { createPricingCatalog } from "../src/pricing/pricing-catalog.js";
import { pricingInput, quoteInput } from "./pricing.fixtures.js";
import { fakeBudgetStore, budgetTeamId } from "./budgets.fixtures.js";

const reservationId = "9adf1ca1-a123-4234-9123-12abcdef5678";
const held = (input: ReservationInput): ReservationView => ({
  ...input,
  periodStart: new Date("2026-12-01Z"),
  state: "reserved",
  settlement: null,
});

test("budget accounting reserves exact quoted amounts and pins full pricing/selection", async () => {
  const catalog = createPricingCatalog(pricingInput());
  const store = fakeBudgetStore({
    reserve: async (input) => {
      assert.equal(input.tokens, 1100n);
      assert.equal(input.nanorupees, 88000000n);
      assert.equal(input.pricingVersion, catalog.version);
      assert.deepEqual(input.pricingSnapshot.selection, {
        provider: "openai",
        model: "test-model",
      });
      return held(input);
    },
  });

  assert.equal(
    (
      await createBudgetAccounting(store, catalog).reserve(
        budgetTeamId,
        reservationId,
        quoteInput,
      )
    ).state,
    "reserved",
  );
});

test("settlement uses reserved prices after active pricing changes", async () => {
  const old = createPricingCatalog(pricingInput());
  let reservation: ReservationView | undefined;
  const store = fakeBudgetStore({
    reserve: async (input) => {
      reservation = held(input);
      return reservation;
    },
    find: async () => reservation,
    settle: async (_team, _id, actual) => {
      assert.deepEqual(actual, {
        tokens: 1100n,
        nanorupees: 88000000n,
        usage: {
          inputTokens: 1000n,
          cachedInputTokens: 200n,
          outputTokens: 100n,
        },
      });
      return {
        ...reservation!,
        state: "settled",
        settlement: { ...actual, overrun: false },
      };
    },
  });

  await createBudgetAccounting(store, old).reserve(
    budgetTeamId,
    reservationId,
    quoteInput,
  );

  const next = pricingInput();

  next.fx.usdToInr = "160";

  const result = await createBudgetAccounting(
    store,
    createPricingCatalog(next),
  ).settle(budgetTeamId, reservationId, quoteInput);

  assert.equal(result.state, "settled");
});

test("unknown reservation, changed model or corrupt snapshot cannot settle", async () => {
  const catalog = createPricingCatalog(pricingInput());
  let reservation: ReservationView | undefined;
  const store = fakeBudgetStore({
    reserve: async (input) => {
      reservation = held(input);
      return reservation;
    },
    find: async () => reservation,
  });
  const accounting = createBudgetAccounting(store, catalog);

  await assert.rejects(
    accounting.settle(budgetTeamId, reservationId, quoteInput),
    /not found/,
  );
  await accounting.reserve(budgetTeamId, reservationId, quoteInput);
  await assert.rejects(
    accounting.settle(budgetTeamId, reservationId, {
      ...quoteInput,
      provider: "gemini",
    }),
    /model differs/,
  );

  reservation!.pricingSnapshot = {
    ...reservation!.pricingSnapshot,
    label: "corrupt",
  };

  await assert.rejects(
    accounting.settle(budgetTeamId, reservationId, quoteInput),
    /Invalid reservation pricing/,
  );
});
