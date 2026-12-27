import type { ContestTeamStore } from "@tomato/database";
import { Router } from "express";
import type { GatewayConfig } from "../config.js";
import { createContestTeamController } from "../controllers/contest-team.controller.js";
import type { LLMProvider } from "../providers/provider.types.js";

export const createEvaluationRouter = (
  providers: readonly LLMProvider[],
  config: GatewayConfig,
  contestTeams?: ContestTeamStore,
) => {
  const router = Router();

  router.get("/providers", (_request, reply) => {
    reply.header("cache-control", "no-store");
    reply.json({
      providers: [...new Set(providers.map((provider) => provider.name))],
    });
  });

  router.post("/team", createContestTeamController(config, contestTeams));

  return router;
};
