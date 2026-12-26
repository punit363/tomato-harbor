import { readConfig } from "../src/config.js";
import { buildApp } from "../src/app.js";
import { createHttpClient } from "./http.js";
import type { IdentityStore } from "@tomato/database";

// Deliberately synthetic values, not current provider prices or FX guidance.
export const pricingInput = () => ({
  label: "synthetic-test-prices",
  fx: {
    usdToInr: "80",
    asOf: "2026-12-25T00:00:00Z",
    sourceUrl: "https://example.com/synthetic-fx",
  },
  models: [
    {
      provider: "openai",
      model: "test-model",
      inputUsdPerMillion: "1",
      cachedInputUsdPerMillion: "0.5",
      outputUsdPerMillion: "2",
      sourceUrl: "https://example.com/synthetic-rates",
    },
    {
      provider: "gemini",
      model: "test-model",
      inputUsdPerMillion: "2",
      cachedInputUsdPerMillion: "1",
      outputUsdPerMillion: "3",
      sourceUrl: "https://example.com/synthetic-rates",
    },
  ],
});

export const quoteInput = {
  provider: "openai" as const,
  model: "test-model",
  inputTokens: 1000,
  cachedInputTokens: 200,
  outputTokens: 100,
};
export const adminKey = "pricing-admin-synthetic-credential-at-least-32";
export const pricingFixture = (input: unknown = pricingInput()) => {
  const unused = async (): Promise<never> => {
    throw new Error("No identity operation expected");
  };
  const store: IdentityStore = {
    authenticate: unused,
    createTeam: unused,
    issueKey: unused,
    revokeKey: unused,
    rotateKey: unused,
  };
  const config = readConfig({
    LOG_LEVEL: "silent",
    ADMIN_API_KEY: adminKey,
    ...(input === null ? {} : { PRICING_CONFIG_JSON: JSON.stringify(input) }),
  });

  return {
    client: createHttpClient(buildApp(config, store)),
    headers: { authorization: `Bearer ${adminKey}` },
  };
};
