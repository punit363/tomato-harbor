export interface CachedText {
  model: string;
  content: string;
}

export interface ExactCacheStore {
  get: (key: string) => Promise<CachedText | null>;
  put: (key: string, value: CachedText) => Promise<void>;
}

export const EXACT_CACHE_TTL_SECONDS = 3600;
export const EXACT_CACHE_MAX_BYTES = 65536;
