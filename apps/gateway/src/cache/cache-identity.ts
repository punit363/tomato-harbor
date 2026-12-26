import type { CacheSettingsView } from "@tomato/contracts";
import type { ChatRequest } from "../providers/provider.types.js";
import type { ModelLimits } from "../budgets/execution/model-limits.js";
import {
  cacheFingerprint,
  exactCacheKey,
  type CacheKeyInput,
} from "./exact-cache-key.js";
import type { CachePromptContext } from "./cache-prompt.js";

type CacheIdentity = CacheKeyInput & {
  cacheSettings: Pick<
    CacheSettingsView,
    "revision" | "ttlSeconds" | "minSimilarity"
  >;
  promptContext: CachePromptContext;
  execution: {
    request: ChatRequest;
    limits: ModelLimits | undefined;
    pricingVersion: string;
  };
};

export const createCacheKeys = (identity: CacheIdentity) => ({
  exactKey: exactCacheKey(identity),
  semanticContextHash: cacheFingerprint({
    cacheVersion: "semantic-v3",
    eligibilityVersion: "public-faq-negative-v1",
    ...identity,
    // Remove only the final user question, retaining all rendered instruction bytes/roles.
    request: {
      ...identity.request,
      messages: identity.request.messages.slice(0, -1),
    },
    execution: {
      ...identity.execution,
      request: {
        ...identity.execution.request,
        messages: identity.execution.request.messages.slice(0, -1),
      },
    },
  }),
});
