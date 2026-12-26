import { z } from "zod";
import { canonicalDecimal, decimalUnits } from "./decimal.js";

const decimal = z
  .string()
  .regex(/^(0|[1-9]\d{0,8})(\.\d{1,9})?$/)
  .transform(canonicalDecimal);
const sourceUrl = z
  .url()
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);

      return url.protocol === "https:" && !url.username && !url.password;
    } catch {
      return false;
    }
  });
const modelPrice = z
  .strictObject({
    provider: z.enum(["openai", "gemini"]),
    model: z.string().trim().min(1).max(256),
    inputUsdPerMillion: decimal,
    cachedInputUsdPerMillion: decimal,
    outputUsdPerMillion: decimal,
    sourceUrl,
  })
  .refine(
    (price) =>
      decimalUnits(price.cachedInputUsdPerMillion) <=
      decimalUnits(price.inputUsdPerMillion),
  );

export const pricingConfigSchema = z
  .strictObject({
    label: z.string().trim().min(1).max(100),
    fx: z.strictObject({
      usdToInr: decimal.refine((value) => decimalUnits(value) > 0n),
      asOf: z.iso
        .datetime({ offset: true })
        .transform((value) => new Date(value).toISOString()),
      sourceUrl,
    }),
    models: z.array(modelPrice).min(1).max(256),
  })
  .refine(
    (config) =>
      new Set(
        config.models.map((price) =>
          JSON.stringify([price.provider, price.model]),
        ),
      ).size === config.models.length,
  );

const tokens = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const pricingQuoteSchema = z
  .strictObject({
    provider: z.enum(["openai", "gemini"]),
    model: z.string().trim().min(1).max(256),
    inputTokens: tokens,
    cachedInputTokens: tokens.default(0),
    outputTokens: tokens,
    expectedPricingVersion: z
      .string()
      .regex(/^pricing-v1-[a-f0-9]{64}$/)
      .optional(),
  })
  .refine(
    (input) =>
      input.cachedInputTokens <= input.inputTokens &&
      Number.isSafeInteger(input.inputTokens + input.outputTokens),
  );

export type PricingQuoteInput = z.infer<typeof pricingQuoteSchema>;
