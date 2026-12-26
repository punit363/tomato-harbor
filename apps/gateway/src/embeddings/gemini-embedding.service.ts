import { z } from "zod";
import { createDeadline } from "../timeouts/deadline.js";
import { ProviderError } from "../providers/provider-error.js";
import { assertEmbeddingInput } from "./embedding-input.js";
import {
  embeddingProfile,
  type EmbeddingService,
} from "./embedding-profile.js";
import { EmbeddingError } from "./embedding-error.js";
import {
  createEmbeddingTransport,
  type EmbeddingFetch,
} from "./gemini-embedding.transport.js";

const tokenResponse = z.object({
  totalTokens: z.number().int().positive().safe(),
});
const vectorResponse = z.object({
  embedding: z.object({
    values: z.array(z.number().finite()).length(embeddingProfile.dimensions),
  }),
});

export const createGeminiEmbeddings = (options: {
  apiKey: string;
  fetch?: EmbeddingFetch;
  timeoutMs?: number;
  maxConcurrent?: number;
  maxCallsPerMinute?: number;
  now?: () => number;
}): EmbeddingService => {
  if (
    typeof options.apiKey !== "string" ||
    !options.apiKey.trim() ||
    options.apiKey.length > 4096
  )
    throw new EmbeddingError("embedding_not_configured");

  const timeoutMs = options.timeoutMs ?? 10000;
  const maxConcurrent = options.maxConcurrent ?? 2;
  const maxCalls = options.maxCallsPerMinute ?? 10;
  const clock = options.now ?? Date.now;

  if (
    ![timeoutMs, maxConcurrent, maxCalls].every(
      (value) => Number.isSafeInteger(value) && value > 0,
    ) ||
    maxCalls < 2 ||
    timeoutMs > 60000 ||
    maxConcurrent > 32 ||
    maxCalls > 1000
  )
    throw new EmbeddingError("embedding_not_configured");

  const transport = createEmbeddingTransport(
    options.apiKey.trim(),
    options.fetch ?? globalThis.fetch,
  );
  let reservations: number[] = [];
  let active = 0;
  let cooldownUntil = 0;

  return {
    profile: embeddingProfile,
    embed: async (text, signal) => {
      if (signal?.aborted) throw new EmbeddingError("embedding_cancelled");

      assertEmbeddingInput(text);

      const now = clock();

      reservations = reservations.filter(
        (timestamp) => timestamp > now - 60000,
      );

      if (cooldownUntil > now)
        throw new EmbeddingError("embedding_rate_limited", cooldownUntil - now);
      if (active >= maxConcurrent) throw new EmbeddingError("embedding_busy");
      if (reservations.length + 2 > maxCalls)
        throw new EmbeddingError(
          "embedding_rate_limited",
          Math.max(1, 60000 - (now - reservations[0]!)),
        );

      // Reserve both HTTP calls up front; failed/aborted preflight does not refund quota.
      reservations.push(now, now);
      active += 1;

      const deadline = createDeadline(signal);
      const started = performance.now();

      deadline.arm(timeoutMs);

      try {
        return await deadline.run(async () => {
          const content = { parts: [{ text }] };
          const counted = tokenResponse.safeParse(
            await transport(
              "countTokens",
              { contents: [content] },
              deadline.signal,
            ),
          );

          if (!counted.success)
            throw new EmbeddingError("embedding_invalid_response");
          if (counted.data.totalTokens > embeddingProfile.maxInputTokens)
            throw new EmbeddingError("embedding_input_too_long");

          deadline.signal.throwIfAborted();

          const result = vectorResponse.safeParse(
            await transport(
              "embedContent",
              {
                model: `models/${embeddingProfile.model}`,
                content,
                taskType: embeddingProfile.taskType,
                outputDimensionality: embeddingProfile.dimensions,
              },
              deadline.signal,
            ),
          );

          if (!result.success)
            throw new EmbeddingError("embedding_invalid_response");

          const scale = Math.max(
            ...result.data.embedding.values.map((value) => Math.abs(value)),
          );

          if (scale === 0)
            throw new EmbeddingError("embedding_invalid_response");

          const scaled = result.data.embedding.values.map(
            (value) => value / scale,
          );
          const norm = Math.hypot(...scaled);

          if (!Number.isFinite(norm) || norm === 0)
            throw new EmbeddingError("embedding_invalid_response");

          return {
            profileId: embeddingProfile.id,
            vector: scaled.map((value) => value / norm),
            countedInputTokens: counted.data.totalTokens,
            durationMs: Math.max(0, performance.now() - started),
          };
        });
      } catch (error) {
        const failure = signal?.aborted
          ? new EmbeddingError("embedding_cancelled")
          : error instanceof ProviderError && error.code === "provider_timeout"
            ? new EmbeddingError("embedding_timeout")
            : error instanceof EmbeddingError
              ? error
              : new EmbeddingError("embedding_unavailable");

        if (failure.code === "embedding_rate_limited")
          cooldownUntil = Math.max(
            cooldownUntil,
            clock() + (failure.retryAfterMs ?? 60000),
          );

        throw failure;
      } finally {
        deadline.dispose();
        active -= 1;
      }
    },
  };
};
