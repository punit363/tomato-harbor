import { createHash } from "node:crypto";
import {
  BudgetError,
  type BudgetAmounts,
  type BudgetActual,
  type BudgetLimits,
  type ReservationInput,
} from "./budget.types.js";

export const maximumBudgetValue = 9223372036854775807n;

export const validateBudgetValue = (value: bigint) => {
  if (typeof value !== "bigint" || value < 0n || value > maximumBudgetValue) {
    throw new BudgetError("invalid_budget");
  }
};

export const validateAmounts = (value: BudgetAmounts) => {
  validateBudgetValue(value.tokens);
  validateBudgetValue(value.nanorupees);
};

export const validateLimits = (value: BudgetLimits) => {
  if (value.tokens !== null) validateBudgetValue(value.tokens);
  if (value.nanorupees !== null) validateBudgetValue(value.nanorupees);
};

export const validateBudgetId = (value: string) => {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw new BudgetError("invalid_budget");
  }
};

const ordered = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(ordered);

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, child]) => [key, ordered(child)]),
    );
  }

  return value;
};

export const reservationFingerprint = (input: ReservationInput) => {
  validateBudgetId(input.id);
  validateBudgetId(input.teamId);
  validateAmounts(input);

  if (!/^pricing-v1-[a-f0-9]{64}$/.test(input.pricingVersion))
    throw new BudgetError("invalid_budget");

  try {
    const raw = JSON.stringify(input.pricingSnapshot);

    if (Buffer.byteLength(raw) > 524288)
      throw new BudgetError("invalid_budget");

    const snapshot = JSON.parse(raw);

    if (
      !snapshot ||
      Array.isArray(snapshot) ||
      typeof snapshot !== "object" ||
      snapshot.version !== input.pricingVersion
    ) {
      throw new BudgetError("invalid_budget");
    }

    const canonical = JSON.stringify({
      tokens: String(input.tokens),
      nanorupees: String(input.nanorupees),
      pricingVersion: input.pricingVersion,
      snapshot: ordered(snapshot),
    });

    return createHash("sha256").update(canonical).digest("hex");
  } catch {
    throw new BudgetError("invalid_budget");
  }
};

export const validateActual = (actual: BudgetActual) => {
  validateAmounts(actual);

  if (actual.usage) {
    const usage = actual.usage;

    validateBudgetValue(usage.inputTokens);
    validateBudgetValue(usage.cachedInputTokens);
    validateBudgetValue(usage.outputTokens);

    if (
      usage.cachedInputTokens > usage.inputTokens ||
      usage.inputTokens + usage.outputTokens !== actual.tokens
    ) {
      throw new BudgetError("invalid_budget");
    }
  }
};
