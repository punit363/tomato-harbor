import { createHash } from "node:crypto";
import { pricingConfigSchema } from "./pricing.schemas.js";

export const createPricingCatalog = (input: unknown) => {
  const parsed = pricingConfigSchema.safeParse(input);

  if (!parsed.success) throw new Error("Invalid pricing configuration");

  const config = parsed.data;
  const models = config.models
    .map((price) => Object.freeze({ ...price }))
    .sort((a, b) => {
      const left = JSON.stringify([a.provider, a.model]);
      const right = JSON.stringify([b.provider, b.model]);

      return left < right ? -1 : left > right ? 1 : 0;
    });
  const canonical = {
    schemaVersion: 1 as const,
    label: config.label,
    fx: Object.freeze({ ...config.fx }),
    models: Object.freeze(models),
  };
  const digest = createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");

  return Object.freeze({ version: `pricing-v1-${digest}`, ...canonical });
};

export type PricingCatalog = ReturnType<typeof createPricingCatalog>;

export const parsePricingConfig = (raw: string): PricingCatalog => {
  try {
    if (raw.length > 262144) throw new Error("Configuration too large");

    return createPricingCatalog(JSON.parse(raw));
  } catch {
    // Parsing/validation errors must not echo the supplied JSON or URLs.
    throw new Error("Invalid pricing configuration");
  }
};
