import type { GatewayConfig } from "../config.js";
import { createCompatibleProvider } from "./compatible.provider.js";
import type { LLMProvider, ProviderOptions } from "./provider.types.js";

export const createGeminiProvider = (options: ProviderOptions): LLMProvider =>
  createCompatibleProvider("gemini", options);

export const createConfiguredGeminiProvider = (
  config: Pick<GatewayConfig, "GEMINI_API_KEY" | "GEMINI_MODEL">,
): LLMProvider | undefined => {
  if (!config.GEMINI_API_KEY || !config.GEMINI_MODEL) {
    return undefined;
  }

  return createGeminiProvider({
    apiKey: config.GEMINI_API_KEY,
    model: config.GEMINI_MODEL,
  });
};
