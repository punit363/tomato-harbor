import { Router } from "express";
import type { BudgetStore, IdentityStore } from "@tomato/database";
import { createTeamController } from "../controllers/teams.controller.js";
import { createApiKeyRouter } from "./api-keys.routes.js";

import { createBudgetsRouter } from "./budgets.routes.js";

export const createTeamsRouter = (
  store?: IdentityStore,
  budgets?: BudgetStore,
) => {
  const router = Router();

  router.use("/:teamId/budget", createBudgetsRouter(budgets));

  router.post("/", createTeamController(store));
  router.use("/:teamId/keys", createApiKeyRouter(store));

  return router;
};
