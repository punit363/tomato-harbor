import type {
  SemanticCachePut,
  SemanticCacheSearch,
  SemanticCacheEntry,
  SemanticCacheMatch,
} from "@tomato/contracts";

export interface SemanticCacheStore {
  put: (input: SemanticCachePut) => Promise<SemanticCacheEntry>;
  search: (input: SemanticCacheSearch) => Promise<SemanticCacheMatch[]>;
  pruneExpired: () => Promise<number>;
}
