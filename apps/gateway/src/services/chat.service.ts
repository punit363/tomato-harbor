import type { GatewayConfig } from "../config.js";
import { createConfiguredOpenAIProvider } from "../providers/openai.provider.js";
import { createConfiguredGeminiProvider } from "../providers/gemini.provider.js";
import type { LLMProvider } from "../providers/provider.types.js";

export const configuredProviders = (config: GatewayConfig): LLMProvider[] =>
  [
    createConfiguredOpenAIProvider(config),
    createConfiguredGeminiProvider(config),
  ].filter((provider): provider is LLMProvider => provider !== undefined);

export const selectProvider = (
  providers: readonly LLMProvider[],
  model: string,
): LLMProvider | undefined =>
  providers.find((provider) => provider.model === model) ?? providers[0];
