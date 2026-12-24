import { Router } from "express";
import type { LLMProvider } from "../providers/provider.types.js";
import { createChatCompletion } from "../controllers/chat.controller.js";

export const createChatRouter = (providers: readonly LLMProvider[]) => {
  const router = Router();

  router.post("/chat/completions", createChatCompletion(providers));

  return router;
};
