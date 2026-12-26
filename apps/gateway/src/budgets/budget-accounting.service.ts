import type { BudgetStore } from "@tomato/database";
import {
  createPricingCatalog,
  type PricingCatalog,
} from "../pricing/pricing-catalog.js";
import { quoteTokens } from "../pricing/quote.service.js";
import type { PricingQuoteInput } from "../pricing/pricing.schemas.js";

// Internal building block: callers must supply verified reservation upper bounds.
// The live provider wrapper supplies ceilings; this service never estimates usage.
export const createBudgetAccounting = (
  store: BudgetStore,
  catalog: PricingCatalog,
) => ({
  reserve: (teamId: string, id: string, bounds: PricingQuoteInput) => {
    const quote = quoteTokens(catalog, bounds);

    return store.reserve({
      teamId,
      id,
      tokens: BigInt(quote.usage.totalTokens),
      nanorupees: BigInt(quote.totalNanorupees),
      pricingVersion: catalog.version,
      pricingSnapshot: {
        ...catalog,
        reservationBounds: quote.usage,
        selection: {
          provider: quote.pricing.model.provider,
          model: quote.pricing.model.model,
        },
      },
    });
  },
  settle: async (teamId: string, id: string, actual: PricingQuoteInput) => {
    const reservation = await store.find(teamId, id);

    if (!reservation) throw new Error("Budget reservation not found");

    const snapshot = reservation.pricingSnapshot;
    if (
      snapshot.schemaVersion !== 1 ||
      snapshot.version !== reservation.pricingVersion
    ) {
      throw new Error("Invalid reservation pricing snapshot");
    }

    const pinned = createPricingCatalog({
      label: snapshot.label,
      fx: snapshot.fx,
      models: snapshot.models,
    });

    if (pinned.version !== reservation.pricingVersion)
      throw new Error("Invalid reservation pricing snapshot");

    const quote = quoteTokens(pinned, {
      ...actual,
      expectedPricingVersion: reservation.pricingVersion,
    });

    const selection = snapshot.selection as
      { provider?: unknown; model?: unknown } | undefined;

    if (
      selection?.provider !== quote.pricing.model.provider ||
      selection?.model !== quote.pricing.model.model
    ) {
      throw new Error("Settlement model differs from reservation");
    }

    return store.settle(teamId, id, {
      tokens: BigInt(quote.usage.totalTokens),
      nanorupees: BigInt(quote.totalNanorupees),
      usage: {
        inputTokens: BigInt(quote.usage.inputTokens),
        cachedInputTokens: BigInt(quote.usage.cachedInputTokens),
        outputTokens: BigInt(quote.usage.outputTokens),
      },
    });
  },
});
