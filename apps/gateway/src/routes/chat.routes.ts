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
) => {
  const router = Router();

  router.post(
    "/chat/completions",
    createRateLimitMiddleware(rateLimits),
    createChatCompletion(providers, enableEvaluationHooks, circuits),
  );

  return router;
};
