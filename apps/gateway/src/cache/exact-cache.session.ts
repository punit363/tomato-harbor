import { beginCacheObservation } from "./cache-observation.js";
import { cacheSettingsViewSchema } from "@tomato/contracts";
import type { CacheSettingsStore } from "@tomato/database";
import { prepareSemanticCache } from "./semantic-cache.session.js";
import type {
  SemanticCacheDependencies,
  SemanticCacheIdentity,
} from "./semantic-cache.types.js";

import { completionFromCache } from "./cache-response.js";
import type { Request, Response } from "express";
import type { ChatCompletion } from "openai/resources/chat/completions";
import { planBudgetAttempt } from "../budgets/execution/model-limits.js";
import type { BudgetExecution } from "../budgets/execution/budget-attempt.js";
import type { ChatRequest, LLMProvider } from "../providers/provider.types.js";
import type { createResponseAttribution } from "../routing/response-attribution.js";
import { traceContext } from "../tracing/trace.context.js";
import { cacheableText } from "./cache-eligibility.js";
import { createCacheKeys } from "./cache-identity.js";
import { cacheAdmission } from "./cache-admission.js";
import type { ExactCacheStore } from "./exact-cache.types.js";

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
  settingsStore?: CacheSettingsStore;
  semantic?: SemanticCacheDependencies;
  signal: AbortSignal;
}) => {
  const observe = beginCacheObservation();
  const { http, reply, store, signal } = options;
  const context = traceContext.getStore();
  const primary = options.providers[0];
  const admission = cacheAdmission(
    options.input,
    http.get("x-tomato-prompt-id"),
    http.get("x-tomato-prompt-version"),
  );
  const bypass: {
    hit: ChatCompletion | null;
    save: (result: ChatCompletion) => Promise<void>;
  } = {
    hit: null,
    save: async () => {},
  };

  reply.header("x-tomato-cache", "BYPASS");
  reply.header("x-tomato-semantic-cache", "BYPASS");

  if (
    !store ||
    !primary ||
    !options.budget.store ||
    http.identity?.contest ||
    context?.experiment ||
    options.stream ||
    signal.aborted ||
    !admission.allowed ||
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

  const savedSettings = await bounded(
    () =>
      options.settingsStore?.get(http.identity!.teamId) ??
      Promise.resolve(undefined),
  );
  const parsedSettings = cacheSettingsViewSchema.safeParse(savedSettings);

  if (signal.aborted || reply.destroyed) return bypass;

  if (
    !parsedSettings.success ||
    parsedSettings.data.teamId !== http.identity!.teamId
  ) {
    reply.header("x-tomato-cache", "UNAVAILABLE");
    observe("unavailable", "bypass");

    return bypass;
  }

  const settings = parsedSettings.data;

  let key: string;
  let semanticIdentity: SemanticCacheIdentity;

  try {
    const plan = planBudgetAttempt(
      primary,
      options.input,
      options.budget.catalog,
      options.budget.limits,
    );

    const identity = {
      promptContext: admission.prompt.context,
      cacheSettings: {
        revision: settings.revision,
        ttlSeconds: settings.ttlSeconds,
        minSimilarity: settings.minSimilarity,
      },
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
    };
    const text = admission.text;
    const keys = createCacheKeys(identity);

    key = keys.exactKey;
    semanticIdentity = {
      teamId: identity.teamId,
      text,
      ttlSeconds: settings.ttlSeconds,
      minSimilarity: settings.minSimilarity,
      intent: admission.intent,
      contextHash: keys.semanticContextHash,
    };
  } catch {
    // Normal provider admission still reports invalid/unavailable budget configuration.
    return bypass;
  }

  const cached = await bounded(() => store.get(key, settings.ttlSeconds));

  if (signal.aborted || reply.destroyed) return bypass;

  const hit = cached ? completionFromCache(cached) : null;
  const validHit = hit && cacheableText(hit) ? hit : null;

  const semantic =
    !validHit && options.semantic
      ? await prepareSemanticCache(semanticIdentity, options.semantic, signal)
      : undefined;

  if (signal.aborted || reply.destroyed) return bypass;

  reply.header(
    "x-tomato-semantic-cache",
    semantic
      ? semantic.hit
        ? "HIT"
        : semantic.unavailable
          ? "UNAVAILABLE"
          : "MISS"
      : "BYPASS",
  );
  reply.header(
    "x-tomato-cache",
    validHit
      ? "HIT"
      : semantic?.hit
        ? "SEMANTIC_HIT"
        : cached === undefined
          ? "UNAVAILABLE"
          : "MISS",
  );

  observe(
    validHit ? "hit" : cached === undefined ? "unavailable" : "miss",
    semantic
      ? semantic.hit
        ? "hit"
        : semantic.unavailable
          ? "unavailable"
          : "miss"
      : "bypass",
    validHit ?? semantic?.hit ?? undefined,
    primary,
    options.budget.catalog,
  );

  return {
    hit: validHit ?? semantic?.hit ?? null,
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

      await bounded(() => store.put(key, value, settings.ttlSeconds));
      await semantic?.save(value);
    },
  };
};
