import type { GatewayConfig } from "../config.js";
import { createGeminiEmbeddings } from "./gemini-embedding.service.js";
import {
  embeddingProfile,
  type EmbeddingService,
} from "./embedding-profile.js";
import { EmbeddingError } from "./embedding-error.js";

export const createConfiguredEmbeddings = (
  config: Pick<GatewayConfig, "GEMINI_API_KEY" | "GEMINI_EMBEDDING_MODEL">,
): EmbeddingService | undefined => {
  if (!config.GEMINI_API_KEY) return undefined;
  if (config.GEMINI_EMBEDDING_MODEL !== embeddingProfile.model)
    throw new EmbeddingError("embedding_not_configured");

  return createGeminiEmbeddings({ apiKey: config.GEMINI_API_KEY });
};
