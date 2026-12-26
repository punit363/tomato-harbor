import type { Identity } from "@tomato/database";

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterMs: number;
}

export interface RateLimitStore {
  consume: (identity: Identity) => Promise<RateLimitDecision>;
}

export const unavailableRateLimitStore: RateLimitStore = {
  consume: async () => {
    throw new Error("Rate limit storage unavailable");
  },
};
