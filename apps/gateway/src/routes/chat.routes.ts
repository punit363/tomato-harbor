import type { ExperimentSettings } from "../experiments/settings.js";
import type { ShadowPublisher } from "../experiments/shadow-queue.js";
import { evaluationMode } from "../evaluations/evaluation-mode.middleware.js";
import type { CacheSettingsStore } from "@tomato/database";
import type { SemanticCacheDependencies } from "../cache/semantic-cache.types.js";
import type { ExactCacheStore } from "../cache/exact-cache.types.js";
import type {
  BudgetStore,
  RoutingStore,
  TopicPolicyStore,
} from "@tomato/database";
import type { PricingCatalog } from "../pricing/pricing-catalog.js";
import type { ModelLimits } from "../budgets/execution/model-limits.js";
import { Router } from "express";
import type { LLMProvider } from "../providers/provider.types.js";
import { createChatCompletion } from "../controllers/chat.controller.js";

import {
  unavailableCircuitStore,
  type CircuitStore,
} from "../breaker/breaker.types.js";

import {
  unavailableRateLimitStore,
  type RateLimitStore,
} from "../rate-limits/rate-limit.types.js";
import { createRateLimitMiddleware } from "../middleware/rate-limit.middleware.js";

export const createChatRouter = (
  providers: readonly LLMProvider[],
  enableEvaluationHooks = false,
  circuits: CircuitStore = unavailableCircuitStore,
  rateLimits: RateLimitStore = unavailableRateLimitStore,
  budget: {
    store?: BudgetStore;
    catalog?: PricingCatalog;
    limits?: ModelLimits;
  } = {},
  routing?: RoutingStore,
  topics?: TopicPolicyStore,
  cache?: ExactCacheStore,
  semantic?: SemanticCacheDependencies,
  cacheSettings?: CacheSettingsStore,
  experiments?: ExperimentSettings,
  shadow?: ShadowPublisher,
) => {
  const router = Router();

  router.post(
    "/chat/completions",
    createRateLimitMiddleware(rateLimits),
    evaluationMode,
    createChatCompletion(
      providers,
      enableEvaluationHooks,
      circuits,
      budget,
      routing,
      topics,
      cache,
      semantic,
      cacheSettings,
      experiments,
      shadow,
    ),
  );

  return router;
};
