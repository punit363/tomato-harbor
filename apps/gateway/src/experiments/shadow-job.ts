import { z } from "zod";

export const SHADOW_STREAM = "tomato:stream:shadow";
export const SHADOW_GROUP = "tomato:shadow-v1";
export const SHADOW_MAX_AGE_MS = 120_000;

// Enqueue only a stable intent. The worker reconstructs this reviewed public text.
export const shadowPrompts = {
  "refund-policy": "What is the refund policy?",
  "refund-timing": "How long does a refund take?",
  "payment-methods": "What payment methods are accepted?",
  "support-hours": "What are the customer support hours?",
} as const;

export const shadowJobSchema = z.strictObject({
  requestId: z.uuid(),
  experimentId: z.uuid(),
  teamId: z.uuid(),
  intent: z.enum([
    "refund-policy",
    "refund-timing",
    "payment-methods",
    "support-hours",
  ]),
  primaryProvider: z.enum(["openai", "gemini"]),
  primaryMs: z.number().finite().min(0).max(120_000),
  primaryValid: z.boolean(),
  enqueuedAt: z.number().int().positive(),
});

export type ShadowJob = z.infer<typeof shadowJobSchema>;

const answer = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().trim().min(1),
          tool_calls: z.array(z.unknown()).max(0).nullish(),
          function_call: z.null().optional(),
        }),
      }),
    )
    .length(1),
});

export const validShadowAnswer = (response: unknown) =>
  answer.safeParse(response).success;
