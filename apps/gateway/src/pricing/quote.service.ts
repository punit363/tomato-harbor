import { decimalUnits, formatUnits } from "./decimal.js";
import type { PricingCatalog } from "./pricing-catalog.js";
import {
  pricingQuoteSchema,
  type PricingQuoteInput,
} from "./pricing.schemas.js";

export class PricingError extends Error {
  constructor(
    readonly code:
      | "invalid_pricing_quote"
      | "pricing_unknown_model"
      | "pricing_version_mismatch",
  ) {
    super(code);
    this.name = "PricingError";
  }
}

export const quoteTokens = (
  catalog: PricingCatalog,
  input: PricingQuoteInput,
) => {
  const parsed = pricingQuoteSchema.safeParse(input);

  if (!parsed.success) throw new PricingError("invalid_pricing_quote");

  const request = parsed.data;

  if (
    request.expectedPricingVersion &&
    request.expectedPricingVersion !== catalog.version
  ) {
    throw new PricingError("pricing_version_mismatch");
  }

  const price = catalog.models.find(
    (candidate) =>
      candidate.provider === request.provider &&
      candidate.model === request.model,
  );

  if (!price) throw new PricingError("pricing_unknown_model");

  const uncachedTokens = BigInt(
    request.inputTokens - request.cachedInputTokens,
  );
  const usdNumerator =
    uncachedTokens * decimalUnits(price.inputUsdPerMillion) +
    BigInt(request.cachedInputTokens) *
      decimalUnits(price.cachedInputUsdPerMillion) +
    BigInt(request.outputTokens) * decimalUnits(price.outputUsdPerMillion);
  const inrNumerator = usdNumerator * decimalUnits(catalog.fx.usdToInr);
  // USD rate and FX each have 9 decimals; per-million and INR scale divide by 10^15.
  const divisor = 1_000_000_000_000_000n;
  const nanorupees = (inrNumerator + divisor - 1n) / divisor;

  return {
    pricingVersion: catalog.version,
    currency: "INR" as const,
    monetaryUnit: "nanorupee" as const,
    rounding: "ceil_total_to_nanorupee" as const,
    usage: {
      inputTokens: request.inputTokens,
      cachedInputTokens: request.cachedInputTokens,
      outputTokens: request.outputTokens,
      totalTokens: request.inputTokens + request.outputTokens,
    },
    totalNanorupees: nanorupees.toString(),
    totalInr: formatUnits(nanorupees),
    pricing: {
      schemaVersion: catalog.schemaVersion,
      label: catalog.label,
      fx: catalog.fx,
      model: price,
    },
  };
};
