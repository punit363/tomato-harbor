import { Router } from "express";
import type { LLMProvider } from "../providers/provider.types.js";
import { createChatCompletion } from "../controllers/chat.controller.js";

import {
  unavailableCircuitStore,
  type CircuitStore,
} from "../breaker/breaker.types.js";

export const createChatRouter = (
  providers: readonly LLMProvider[],
  enableEvaluationHooks = false,
  circuits: CircuitStore = unavailableCircuitStore,
) => {
  const router = Router();

  router.post(
    "/chat/completions",
    createChatCompletion(providers, enableEvaluationHooks, circuits),
  );

  return router;
};
