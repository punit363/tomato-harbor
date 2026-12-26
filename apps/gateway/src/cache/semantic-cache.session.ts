import { traceContext } from "../tracing/trace.context.js";
import { negativeCacheReason } from "./cache-admission.js";
import { publicFaqIntent } from "./public-faq.js";
import { randomUUID } from "node:crypto";
import {
  embeddingVectorSchema,
  semanticCacheMatchSchema,
} from "@tomato/contracts";
import type { ChatCompletion } from "openai/resources/chat/completions";
import { createDeadline } from "../timeouts/deadline.js";
import { cacheableText } from "./cache-eligibility.js";
import { completionFromCache } from "./cache-response.js";
import type { CachedText } from "./exact-cache.types.js";
import type {
  SemanticCacheDependencies,
  SemanticCacheIdentity,
} from "./semantic-cache.types.js";

export const SEMANTIC_MIN_SIMILARITY = 0.94;

export const prepareSemanticCache = async (
  identity: SemanticCacheIdentity,
  dependencies: SemanticCacheDependencies,
  signal: AbortSignal,
) => {
  const ttlSeconds = identity.ttlSeconds ?? 3600;
  const minSimilarity = identity.minSimilarity ?? SEMANTIC_MIN_SIMILARITY;
  const deadline = createDeadline(signal);
  const empty: {
    hit: ChatCompletion | null;
    unavailable: boolean;
    save: (value: CachedText) => Promise<void>;
  } = {
    hit: null,
    unavailable: true,
    save: async () => {},
  };

  if (
    negativeCacheReason(identity.text) ||
    publicFaqIntent(identity.text) !== identity.intent
  )
    return empty;

  deadline.arm(1500);

  try {
    return await deadline.run(async () => {
      const trace = traceContext.getStore();

      if (trace) trace.cache = { ...trace.cache, cacheEmbeddingAttempts: 1 };

      const embedded = await dependencies.embeddings.embed(
        identity.text,
        deadline.signal,
      );
      const parsed = embeddingVectorSchema.safeParse(embedded.vector);

      deadline.signal.throwIfAborted();

      if (
        embedded.profileId !== dependencies.embeddings.profile.id ||
        !parsed.success ||
        !parsed.data.some((value) => value !== 0)
      )
        return empty;

      const query = {
        teamId: identity.teamId,
        profileId: embedded.profileId,
        contextHash: identity.contextHash,
        intent: identity.intent,
        vector: parsed.data,
        minSimilarity,
      };
      const candidates = await dependencies.store.search(query);

      deadline.signal.throwIfAborted();

      const candidate = semanticCacheMatchSchema.safeParse(candidates[0]);
      const now = Date.now();
      const row = candidate.success ? candidate.data : undefined;
      const compatible =
        row &&
        row.teamId === query.teamId &&
        row.profileId === query.profileId &&
        row.contextHash === query.contextHash &&
        row.intent === query.intent &&
        row.similarity >= minSimilarity &&
        row.expiresAt.getTime() > now &&
        row.createdAt.getTime() <= now &&
        row.expiresAt.getTime() - row.createdAt.getTime() <= ttlSeconds * 1000;
      const response = compatible ? completionFromCache(row) : null;
      const hit = response && cacheableText(response) ? response : null;

      return {
        hit,
        unavailable: false,
        save: async (value: CachedText) => {
          if (signal.aborted || hit) return;

          const writing = createDeadline(signal);

          writing.arm(500);

          try {
            await writing.run(() =>
              dependencies.store.put({
                teamId: query.teamId,
                profileId: query.profileId,
                candidateId: randomUUID(),
                contextHash: query.contextHash,
                intent: query.intent,
                vector: query.vector,
                ...value,
                ttlSeconds,
              }),
            );
          } catch {
            // Optional population must not change a completed inference/accounting result.
          } finally {
            writing.dispose();
          }
        },
      };
    });
  } catch {
    return empty;
  } finally {
    deadline.dispose();
  }
};
