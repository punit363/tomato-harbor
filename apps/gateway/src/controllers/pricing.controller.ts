import type { RequestHandler } from "express";
import type { PricingCatalog } from "../pricing/pricing-catalog.js";
import { pricingQuoteSchema } from "../pricing/pricing.schemas.js";
import { PricingError, quoteTokens } from "../pricing/quote.service.js";

export const showPricing =
  (catalog?: PricingCatalog): RequestHandler =>
  (_request, reply) => {
    reply.header("cache-control", "no-store");

    if (!catalog) {
      reply.status(503).json({
        error: {
          message: "Model pricing is not configured.",
          type: "server_error",
          code: "pricing_not_configured",
          param: null,
        },
      });
      return;
    }

    reply.json(catalog);
  };

export const createPricingQuote =
  (catalog?: PricingCatalog): RequestHandler =>
  (request, reply) => {
    reply.header("cache-control", "no-store");

    if (!catalog) {
      reply.status(503).json({
        error: {
          message: "Model pricing is not configured.",
          type: "server_error",
          code: "pricing_not_configured",
          param: null,
        },
      });
      return;
    }

    const parsed = pricingQuoteSchema.safeParse(request.body);

    if (!parsed.success) {
      reply.status(400).json({
        error: {
          message: "Invalid pricing quote request.",
          type: "invalid_request_error",
          code: "invalid_pricing_quote",
          param: null,
        },
      });
      return;
    }

    try {
      reply.json(quoteTokens(catalog, parsed.data));
    } catch (error) {
      if (!(error instanceof PricingError)) throw error;

      reply.status(error.code === "pricing_version_mismatch" ? 409 : 400).json({
        error: {
          message: "Pricing quote could not be calculated.",
          type: "invalid_request_error",
          code: error.code,
          param: null,
        },
      });
    }
  };
