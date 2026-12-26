import type { FaqIntent } from "@tomato/contracts";
import type { SemanticCacheStore } from "@tomato/database";
import type { EmbeddingService } from "../embeddings/embedding-profile.js";

export interface SemanticCacheDependencies {
  embeddings: EmbeddingService;
  store: SemanticCacheStore;
}

export interface SemanticCacheIdentity {
  teamId: string;
  contextHash: string;
  intent: FaqIntent;
  text: string;
  ttlSeconds?: number;
  minSimilarity?: number;
}
