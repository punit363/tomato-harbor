import { z } from "zod";
import { normalizedUsage } from "../budgets/execution/provider-usage.js";
import { EXACT_CACHE_MAX_BYTES } from "./exact-cache.types.js";
import type { ChatRequest } from "../providers/provider.types.js";
import { redactRequest } from "../guardrails/pii/redact-request.js";

// A deliberately narrow rollout, not a classifier for arbitrary public/private text.
// Match eligibility loosely, but retain the original bytes in the exact cache key.
const publicQuestions = new Set([
  "what is the refund policy?",
  "what is tomato's refund policy?",
  "how long does a refund take?",
  "how long do refunds take?",
  "what payment methods are accepted?",
  "what are the customer support hours?",
]);

export const eligibleExactRequest = (request: ChatRequest): boolean => {
  const message = request.messages[0];

  if (
    request.messages.length !== 1 ||
    !message ||
    message.role !== "user" ||
    typeof message.content !== "string" ||
    Object.keys(message).some((key) => !["role", "content"].includes(key)) ||
    request.tools !== undefined ||
    request.tool_choice !== undefined ||
    request.parallel_tool_calls !== undefined ||
    request.response_format !== undefined ||
    request.user !== undefined ||
    (request.n ?? 1) !== 1
  )
    return false;

  return publicQuestions.has(message.content.trim().toLowerCase());
};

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
