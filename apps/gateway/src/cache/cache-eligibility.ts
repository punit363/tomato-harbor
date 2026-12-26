import { z } from "zod";
import { normalizedUsage } from "../budgets/execution/provider-usage.js";
import { EXACT_CACHE_MAX_BYTES } from "./exact-cache.types.js";
import type { ChatRequest } from "../providers/provider.types.js";
import { redactRequest } from "../guardrails/pii/redact-request.js";

import { cacheAdmission } from "./cache-admission.js";

export const eligibleExactRequest = (request: ChatRequest): boolean =>
  cacheAdmission(request).allowed;

const cacheableCompletion = z.looseObject({
  object: z.literal("chat.completion"),
  model: z.string().min(1).max(256),
  choices: z
    .array(
      z.looseObject({
        index: z.literal(0),
        finish_reason: z.literal("stop"),
        message: z.strictObject({
          role: z.literal("assistant"),
          content: z.string().min(1).max(EXACT_CACHE_MAX_BYTES),
          refusal: z.null().optional(),
        }),
      }),
    )
    .length(1),
  usage: z.unknown(),
});

export const cacheableText = (result: unknown) => {
  try {
    const parsed = cacheableCompletion.safeParse(result);

    if (!parsed.success || !normalizedUsage(parsed.data.usage)) return null;

    const content = parsed.data.choices[0]!.message.content;

    if (!content.trim() || Buffer.byteLength(content) > EXACT_CACHE_MAX_BYTES)
      return null;

    const sanitized = redactRequest({
      messages: [{ role: "assistant", content, name: parsed.data.model }],
    });

    if (Object.values(sanitized.counts).some((count) => count > 0)) return null;

    return { model: parsed.data.model, content };
  } catch {
    return null;
  }
};
