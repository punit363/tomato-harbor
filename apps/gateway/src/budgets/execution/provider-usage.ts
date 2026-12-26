import { z } from "zod";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const usageSchema = z
  .object({
    prompt_tokens: count,
    completion_tokens: count,
    total_tokens: count,
    prompt_tokens_details: z
      .object({
        cached_tokens: count.optional(),
        cache_write_tokens: z.literal(0).optional(),
        image_tokens: z.literal(0).optional(),
        audio_tokens: z.literal(0).optional(),
      })
      .nullable()
      .optional(),
    completion_tokens_details: z
      .object({
        reasoning_tokens: count.optional(),
        image_tokens: z.literal(0).optional(),
        audio_tokens: z.literal(0).optional(),
      })
      .nullable()
      .optional(),
  })
  .refine(
    (usage) =>
      Number.isSafeInteger(usage.prompt_tokens + usage.completion_tokens) &&
      usage.total_tokens === usage.prompt_tokens + usage.completion_tokens &&
      (usage.prompt_tokens_details?.cached_tokens ?? 0) <=
        usage.prompt_tokens &&
      (usage.completion_tokens_details?.reasoning_tokens ?? 0) <=
        usage.completion_tokens,
  );

export const normalizedUsage = (value: unknown) => {
  const parsed = usageSchema.safeParse(value);

  if (!parsed.success) return undefined;

  return {
    inputTokens: parsed.data.prompt_tokens,
    cachedInputTokens: parsed.data.prompt_tokens_details?.cached_tokens ?? 0,
    outputTokens: parsed.data.completion_tokens,
  };
};

export const createUsageCollector = () => {
  let result: ReturnType<typeof normalizedUsage>;
  let invalid = false;
  let seen = false;

  return {
    observe: (chunk: ChatCompletionChunk) => {
      if (chunk.usage == null) return;

      const next = normalizedUsage(chunk.usage);

      if (!next || (seen && JSON.stringify(next) !== JSON.stringify(result)))
        invalid = true;

      result = next;
      seen = true;
    },
    confirmed: () => (invalid ? undefined : result),
  };
};
