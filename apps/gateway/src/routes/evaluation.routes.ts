import { Router } from "express";
import type { LLMProvider } from "../providers/provider.types.js";

export const createEvaluationRouter = (providers: readonly LLMProvider[]) => {
  const router = Router();

  router.get("/providers", (_request, reply) => {
    reply.header("cache-control", "no-store");
    reply.json({
      providers: [...new Set(providers.map((provider) => provider.name))],
    });
  });

  return router;
};
