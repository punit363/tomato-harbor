import type { GatewayConfig } from "../config.js";
import { createCompatibleProvider } from "./compatible.provider.js";
import type { LLMProvider, ProviderOptions } from "./provider.types.js";

export const createOpenAIProvider = (options: ProviderOptions): LLMProvider =>
  createCompatibleProvider("openai", options);

export const createConfiguredOpenAIProvider = (
  config: Pick<GatewayConfig, "OPENAI_API_KEY" | "OPENAI_MODEL">,
): LLMProvider | undefined => {
  if (!config.OPENAI_API_KEY || !config.OPENAI_MODEL) {
    return undefined;
  }

  return createOpenAIProvider({
    apiKey: config.OPENAI_API_KEY,
    model: config.OPENAI_MODEL,
  });
};
