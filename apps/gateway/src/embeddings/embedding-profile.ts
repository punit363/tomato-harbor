import { EMBEDDING_DIMENSIONS } from "@tomato/contracts";
import { createHash } from "node:crypto";
import { PII_VERSION } from "../guardrails/pii/redact-request.js";

const configuration = {
  provider: "gemini",
  model: "gemini-embedding-001",
  taskType: "SEMANTIC_SIMILARITY",
  dimensions: EMBEDDING_DIMENSIONS,
  normalization: "l2",
  inputPolicy: `reject-pii-${PII_VERSION}-preserve-text-v1`,
  maxInputTokens: 2048,
  version: 1,
} as const;

export const embeddingProfile = Object.freeze({
  ...configuration,
  id: `embedding-v1-${createHash("sha256").update(JSON.stringify(configuration)).digest("hex")}`,
});

export interface EmbeddingResult {
  profileId: string;
  vector: number[];
  countedInputTokens: number;
  durationMs: number;
}

export interface EmbeddingService {
  readonly profile: typeof embeddingProfile;
  embed: (text: string, signal?: AbortSignal) => Promise<EmbeddingResult>;
}
