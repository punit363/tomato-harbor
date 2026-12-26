import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  reservationFingerprint,
  validateAmounts,
  validateLimits,
  maximumBudgetValue,
} from "../src/budgets/budget.validation.js";
import { BudgetError } from "../src/budgets/budget.types.js";

const input = () => ({
  teamId: randomUUID(),
  id: randomUUID(),
  tokens: 10n,
  nanorupees: 20n,
  pricingVersion: `pricing-v1-${"a".repeat(64)}`,
  pricingSnapshot: {
    version: `pricing-v1-${"a".repeat(64)}`,
    model: "synthetic",
    nested: { b: 1, a: 2 },
  },
});

test("canonical pricing metadata gives stable reservation fingerprints", () => {
  const value = input();
  const reordered = {
    ...value,
    pricingSnapshot: {
      nested: { a: 2, b: 1 },
      model: "synthetic",
      version: value.pricingVersion,
    },
  };

  assert.equal(
    reservationFingerprint(value),
    reservationFingerprint(reordered),
  );
  assert.notEqual(
    reservationFingerprint(value),
    reservationFingerprint({ ...value, tokens: 11n }),
  );
  assert.notEqual(
    reservationFingerprint(value),
    reservationFingerprint({ ...value, nanorupees: 21n }),
  );
});

for (const invalid of [-1n, maximumBudgetValue + 1n, 1 as unknown as bigint]) {
  test(`reject invalid accounting integer ${invalid}`, () => {
    assert.throws(
      () => validateAmounts({ tokens: invalid, nanorupees: 0n }),
      BudgetError,
    );
    assert.throws(
      () => validateLimits({ tokens: null, nanorupees: invalid }),
      BudgetError,
    );
  });
}

test("limits distinguish explicit zero from unlimited", () => {
  assert.doesNotThrow(() => validateLimits({ tokens: null, nanorupees: 0n }));
  assert.doesNotThrow(() =>
    validateAmounts({
      tokens: maximumBudgetValue,
      nanorupees: maximumBudgetValue,
    }),
  );
});

test("reservation metadata must carry its version and cannot be oversized", () => {
  const value = input();

  assert.throws(
    () =>
      reservationFingerprint({
        ...value,
        pricingSnapshot: { version: "wrong" },
      }),
    BudgetError,
  );
  assert.throws(
    () =>
      reservationFingerprint({
        ...value,
        pricingSnapshot: {
          ...value.pricingSnapshot,
          oversized: "x".repeat(524288),
        },
      }),
    BudgetError,
  );
  assert.throws(
    () =>
      reservationFingerprint({ ...value, pricingVersion: "private-invalid" }),
    { message: "invalid_budget" },
  );
  assert.throws(
    () => reservationFingerprint({ ...value, id: "not-uuid" }),
    BudgetError,
  );
});

test("confirmed usage must match total and cached input must be a subset", async () => {
  const { validateActual } =
    await import("../src/budgets/budget.validation.js");
  const actual = {
    tokens: 12n,
    nanorupees: 8n,
    usage: { inputTokens: 10n, cachedInputTokens: 2n, outputTokens: 2n },
  };

  assert.doesNotThrow(() => validateActual(actual));
  assert.throws(() => validateActual({ ...actual, tokens: 13n }), BudgetError);
  assert.throws(
    () =>
      validateActual({
        ...actual,
        usage: { ...actual.usage, cachedInputTokens: 11n },
      }),
    BudgetError,
  );
});
