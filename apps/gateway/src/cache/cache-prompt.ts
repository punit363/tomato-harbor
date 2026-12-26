import { z } from "zod";
import type { ChatRequest } from "../providers/provider.types.js";
import { cacheFingerprint } from "./exact-cache-key.js";

export const publicFaqInstructions = Object.freeze([
  "You are Tomato's public FAQ assistant. Answer concisely.",
  "You are Tomato's public FAQ assistant. Explain answers in simple language.",
]);

const promptReference = z.strictObject({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9_-]*$/)
    .refine((value) => value.trim() === value),
  version: z
    .string()
    .min(1)
    .max(10)
    .regex(/^[1-9][0-9]*$/)
    .refine((value) => value.trim() === value)
    .transform(Number)
    .pipe(z.number().int().min(1).max(2147483647)),
});

export interface CachePromptContext {
  version: "cache-prompt-v1";
  reference: { id: string; version: number } | null;
  instructionsHash: string;
}

export const resolveCachePrompt = (
  request: ChatRequest,
  id?: string,
  version?: string,
) => {
  const supplied = id !== undefined || version !== undefined;
  const parsed = supplied
    ? promptReference.safeParse({ id, version })
    : undefined;

  if (parsed && !parsed.success) return null;

  if (request.messages.length < 1 || request.messages.length > 2) return null;

  const question = request.messages.at(-1)!;
  const instructions = request.messages.slice(0, -1);

  if (
    question.role !== "user" ||
    typeof question.content !== "string" ||
    Object.keys(question).some((key) => !["role", "content"].includes(key))
  )
    return null;

  for (const message of instructions) {
    if (
      !parsed?.success ||
      !["system", "developer"].includes(message.role) ||
      typeof message.content !== "string" ||
      !publicFaqInstructions.includes(message.content) ||
      Object.keys(message).some((key) => !["role", "content"].includes(key))
    )
      return null;
  }

  const context: CachePromptContext = {
    version: "cache-prompt-v1",
    reference: parsed?.success ? parsed.data : null,
    instructionsHash: cacheFingerprint(instructions),
  };

  return { question, context };
};
