import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import type { ChatCompletion } from "openai/resources/chat/completions";
import { planBudgetAttempt } from "../budgets/execution/model-limits.js";
import type { BudgetExecution } from "../budgets/execution/budget-attempt.js";
import type { ChatRequest, LLMProvider } from "../providers/provider.types.js";
import type { createResponseAttribution } from "../routing/response-attribution.js";
import { traceContext } from "../tracing/trace.context.js";
import { cacheableText, eligibleExactRequest } from "./cache-eligibility.js";
import { exactCacheKey } from "./exact-cache-key.js";
import type { CachedText, ExactCacheStore } from "./exact-cache.types.js";

const completionFromCache = (value: CachedText): ChatCompletion => ({
  id: `chatcmpl-cache-${randomUUID()}`,
  object: "chat.completion",
  created: Math.floor(Date.now() / 1000),
  model: value.model,
  choices: [
    {
      index: 0,
      message: { role: "assistant", content: value.content, refusal: null },
      finish_reason: "stop",
      logprobs: null,
    },
  ],
  // Counts describe this invocation: no provider tokens were consumed on a hit.
  usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
});

const bounded = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      Promise.resolve().then(work),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 100);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
};

export const prepareExactCache = async (options: {
  http: Request;
  reply: Response;
  model: string;
  stream: boolean;
  input: ChatRequest;
  providers: readonly LLMProvider[];
  attribution: ReturnType<typeof createResponseAttribution>;
  budget: Omit<BudgetExecution, "teamId" | "requestId">;
  store?: ExactCacheStore;
  signal: AbortSignal;
}) => {
  const { http, reply, store, signal } = options;
  const context = traceContext.getStore();
  const primary = options.providers[0];
  const bypass: {
    hit: ChatCompletion | null;
    save: (result: ChatCompletion) => Promise<void>;
  } = {
    hit: null,
    save: async () => {},
  };

  reply.header("x-tomato-cache", "BYPASS");

  if (
    !store ||
    !primary ||
    !options.budget.store ||
    options.stream ||
    signal.aborted ||
    !eligibleExactRequest(options.input) ||
    context?.pii?.piiStatus !== "clean" ||
    context.topics?.topicsStatus !== "allowed" ||
    context.topics.topicsRevision === undefined ||
    [
      "x-tomato-chaos",
      "x-tomato-eval",
      "x-tomato-shadow",
      "x-tomato-session-id",
      "x-tomato-cache",
    ].some((header) => http.get(header) !== undefined) ||
    /no-cache|no-store|max-age\s*=\s*0/i.test(http.get("cache-control") ?? "")
  )
    return bypass;

  let key: string;

  try {
    const plan = planBudgetAttempt(
      primary,
      options.input,
      options.budget.catalog,
      options.budget.limits,
    );

    key = exactCacheKey({
      teamId: http.identity!.teamId,
      requestedModel: options.model,
      request: options.input,
      providers: options.providers.map(({ name, model }) => ({ name, model })),
      routing: options.attribution.snapshot(),
      topicsRevision: context.topics.topicsRevision,
      topicsVersion: context.topics.topicsVersion!,
      piiVersion: context.pii.piiVersion!,
      execution: {
        request: plan.request,
        limits: options.budget.limits,
        pricingVersion: plan.catalog.version,
      },
    });
  } catch {
    // Normal provider admission still reports invalid/unavailable budget configuration.
    return bypass;
  }

  const cached = await bounded(() => store.get(key));

  if (signal.aborted || reply.destroyed) return bypass;

  const hit = cached ? completionFromCache(cached) : null;
  const validHit = hit && cacheableText(hit) ? hit : null;

  reply.header(
    "x-tomato-cache",
    validHit ? "HIT" : cached === undefined ? "UNAVAILABLE" : "MISS",
  );

  return {
    hit: validHit,
    save: async (result: ChatCompletion) => {
      if (signal.aborted || reply.destroyed) return;

      const serving = options.attribution.snapshot();
      const value = cacheableText(result);

      // A fallback answer must not populate the preferred provider's cache entry.
      if (
        !value ||
        serving.provider !== primary.name ||
        serving.fallbackAttempted
      )
        return;

      await bounded(() => store.put(key, value));
    },
  };
};
