import type { ChatCompletion } from "openai/resources/chat/completions";
import type { LLMProvider } from "../providers/provider.types.js";
import type { PricingCatalog } from "../pricing/pricing-catalog.js";
import { quoteTokens } from "../pricing/quote.service.js";
import { traceContext } from "../tracing/trace.context.js";

export const beginCacheObservation = () => {
  const context = traceContext.getStore();
  const started = performance.now();
  const fields = {
    cacheExact: "bypass" as const,
    cacheSemantic: "bypass" as const,
  };

  if (context) context.cache = fields;

  return (
    exact: "hit" | "miss" | "bypass" | "unavailable",
    semantic: "hit" | "miss" | "bypass" | "unavailable",
    result?: ChatCompletion,
    provider?: LLMProvider,
    catalog?: PricingCatalog,
  ) => {
    if (!context) return;

    context.cache = {
      ...context.cache,
      cacheExact: exact,
      cacheSemantic: semantic,
      cacheLookupMs: Math.min(300000, Math.max(0, performance.now() - started)),
    };

    if (
      !result ||
      !provider ||
      !catalog ||
      (exact !== "hit" && semantic !== "hit")
    )
      return;

    try {
      const content = result.choices[0]?.message.content;

      if (typeof content !== "string") return;

      // A transparent size proxy, not a tokenizer or historical provider usage.
      const outputTokens = Math.ceil(Buffer.byteLength(content) / 4);
      const quote = quoteTokens(catalog, {
        provider: provider.name,
        model: provider.model,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens,
      });

      if (quote.totalNanorupees.length <= 30)
        context.cache = {
          ...context.cache,
          cacheEstimateMethod: "utf8_output_div4_v1",
          cacheGrossOutputNanorupees: quote.totalNanorupees,
          cacheEstimatePricingVersion: catalog.version,
        };
    } catch {
      // Missing estimates are unknown; never substitute a fabricated zero or change inference.
    }
  };
};
