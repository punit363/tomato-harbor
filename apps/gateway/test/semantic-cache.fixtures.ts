import type { SemanticCacheStore } from "@tomato/database";
import type {
  SemanticCacheEntry,
  SemanticCacheMatch,
  SemanticCachePut,
  SemanticCacheSearch,
} from "@tomato/contracts";
import {
  embeddingProfile,
  type EmbeddingService,
} from "../src/embeddings/embedding-profile.js";
import { exactFixture } from "./exact-cache.fixtures.js";

export const paraphrase = {
  model: "auto",
  messages: [
    { role: "user" as const, content: "When are refunds usually processed?" },
  ],
};
export const vector = (x = 1, y = 0) => [x, y, ...Array<number>(766).fill(0)];

export const fakeSemantic = () => {
  const embedded: string[] = [];
  const rows = new Map<string, SemanticCacheEntry & { vector: number[] }>();
  const queries: SemanticCacheSearch[] = [];
  const writes: SemanticCachePut[] = [];
  const embeddings: EmbeddingService = {
    profile: embeddingProfile,
    embed: async (text) => {
      embedded.push(text);

      return {
        profileId: embeddingProfile.id,
        vector: vector(),
        countedInputTokens: 8,
        durationMs: 1,
      };
    },
  };
  const store: SemanticCacheStore = {
    put: async (input) => {
      writes.push(structuredClone(input));

      const { vector, ttlSeconds = 3600, ...fields } = input;
      const createdAt = new Date();
      const row = {
        ...fields,
        createdAt,
        expiresAt: new Date(createdAt.getTime() + ttlSeconds * 1000),
      };

      rows.set(input.candidateId, { ...row, vector: [...vector] });

      return row;
    },
    search: async (input) => {
      queries.push(structuredClone(input));

      const similarity = (stored: number[]) => {
        const dot = stored.reduce(
          (sum, value, index) => sum + value * input.vector[index]!,
          0,
        );

        return dot / (Math.hypot(...stored) * Math.hypot(...input.vector));
      };
      const matches: SemanticCacheMatch[] = [...rows.values()]
        .filter(
          (row) =>
            row.teamId === input.teamId &&
            row.profileId === input.profileId &&
            row.contextHash === input.contextHash &&
            row.intent === input.intent &&
            row.expiresAt.getTime() > Date.now(),
        )
        .map(({ vector, ...row }) => ({
          ...row,
          similarity: similarity(vector),
        }))
        .filter((row) => row.similarity >= (input.minSimilarity ?? 0.94))
        .sort(
          (a, b) =>
            b.similarity - a.similarity ||
            a.candidateId.localeCompare(b.candidateId),
        );

      return structuredClone(matches.slice(0, 1));
    },
    pruneExpired: async () => 0,
  };

  return { embeddings, store, rows, embedded, queries, writes };
};

export const semanticFixture = (
  options: Parameters<typeof exactFixture>[0] = {},
) => {
  const semantic = fakeSemantic();
  const f = exactFixture({
    ...options,
    semantic: options.semantic ?? semantic,
  });

  return { ...f, semantic };
};
