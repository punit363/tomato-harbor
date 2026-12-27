import type { Request, Response } from "express";
import type { ChatCompletion } from "openai/resources/chat/completions";
import type { ChatRequest, ProviderName } from "../providers/provider.types.js";
import { publicFaqIntent } from "../cache/public-faq.js";
import { traceContext } from "../tracing/trace.context.js";
import { canExperiment, experimentBucket } from "./assignment.js";
import { shadowJobSchema, validShadowAnswer } from "./shadow-job.js";
import type { ShadowPublisher } from "./shadow-queue.js";
import type { ShadowSettings } from "./settings.js";

export const scheduleShadow = (input: {
  settings: ShadowSettings;
  publisher: ShadowPublisher;
  request: Request;
  reply: Response;
  chat: ChatRequest;
  response: ChatCompletion;
  actualProvider?: ProviderName;
  primaryMs: number;
}) => {
  const { settings, request, reply, chat, actualProvider } = input;

  if (
    !canExperiment(request) ||
    request.identity!.teamId !== settings.teamId ||
    !actualProvider ||
    actualProvider === settings.provider ||
    traceContext.getStore()?.pii?.piiStatus !== "clean" ||
    chat.messages.length !== 1 ||
    chat.tools ||
    chat.functions ||
    chat.response_format ||
    experimentBucket(settings.id, request.requestId) >= settings.samplePercent
  )
    return;

  const [message] = chat.messages;

  if (message?.role !== "user" || typeof message.content !== "string") return;

  const intent = publicFaqIntent(message.content);

  if (!intent) return;

  const job = shadowJobSchema.safeParse({
    requestId: request.requestId,
    experimentId: settings.id,
    teamId: settings.teamId,
    intent,
    primaryProvider: actualProvider,
    primaryMs: input.primaryMs,
    primaryValid: validShadowAnswer(input.response),
    enqueuedAt: Date.now(),
  });

  if (job.success) reply.once("finish", () => input.publisher(job.data));
};
