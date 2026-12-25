import { Router } from "express";
import type { LLMProvider } from "../providers/provider.types.js";
import { createChatCompletion } from "../controllers/chat.controller.js";

export const createChatRouter = (
  providers: readonly LLMProvider[],
  enableEvaluationHooks = false,
) => {
  const router = Router();

  router.post(
    "/chat/completions",
    createChatCompletion(providers, enableEvaluationHooks),
  );

  return router;
};
