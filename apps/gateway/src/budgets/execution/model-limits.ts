import { z } from "zod";
import { assertTextBillingProfile } from "./billing-profile.js";
import type {
  ChatRequest,
  LLMProvider,
} from "../../providers/provider.types.js";
import type { PricingCatalog } from "../../pricing/pricing-catalog.js";
import { BudgetExecutionError } from "./budget-execution-error.js";

const modelLimit = z
  .strictObject({
    provider: z.enum(["openai", "gemini"]),
    model: z.string().trim().min(1).max(256),
    billingProfile: z.literal("flat_text_tokens_v1"),
    maxInputTokens: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    maxOutputTokens: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    outputTokenParameter: z.enum(["max_tokens", "max_completion_tokens"]),
  })
  .refine((limit) =>
    Number.isSafeInteger(limit.maxInputTokens + limit.maxOutputTokens),
  );

export const modelLimitsSchema = z
  .array(modelLimit)
  .min(1)
  .max(256)
  .refine(
    (limits) =>
      new Set(
        limits.map((limit) => JSON.stringify([limit.provider, limit.model])),
      ).size === limits.length,
  );
export type ModelLimits = z.infer<typeof modelLimitsSchema>;

export const planBudgetAttempt = (
  provider: Pick<LLMProvider, "name" | "model">,
  request: ChatRequest,
  catalog?: PricingCatalog,
  limits?: ModelLimits,
) => {
  const limit = limits?.find(
    (candidate) =>
      candidate.provider === provider.name &&
      candidate.model === provider.model,
  );
  const price = catalog?.models.find(
    (candidate) =>
      candidate.provider === provider.name &&
      candidate.model === provider.model,
  );

  if (!limit || !price || !catalog)
    throw new BudgetExecutionError("budget_model_not_configured", 503);

  assertTextBillingProfile(request);

  if (request.max_tokens != null && request.max_completion_tokens != null)
    throw new BudgetExecutionError("budget_request_unsupported", 400);

  const output =
    request.max_completion_tokens ??
    request.max_tokens ??
    Math.min(2048, limit.maxOutputTokens);

  if (
    !Number.isSafeInteger(output) ||
    output < 1 ||
    output > limit.maxOutputTokens
  )
    throw new BudgetExecutionError("budget_request_unsupported", 400);

  const adjusted = { ...request };

  delete adjusted.max_tokens;
  delete adjusted.max_completion_tokens;
  adjusted[limit.outputTokenParameter] = output;

  return {
    request: adjusted,
    catalog,
    bounds: {
      provider: provider.name,
      model: provider.model,
      inputTokens: limit.maxInputTokens,
      cachedInputTokens: 0,
      outputTokens: output,
    },
  };
};
