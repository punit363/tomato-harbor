import type { LLMProvider } from "../providers/provider.types.js";
import { createRoutingPoliciesRouter } from "./routing-policies.routes.js";
import { Router } from "express";
import type {
  BudgetStore,
  IdentityStore,
  RoutingStore,
} from "@tomato/database";
import { createTeamController } from "../controllers/teams.controller.js";
import { createApiKeyRouter } from "./api-keys.routes.js";

import { createBudgetsRouter } from "./budgets.routes.js";

export const createTeamsRouter = (
  store?: IdentityStore,
  budgets?: BudgetStore,
  providers: readonly LLMProvider[] = [],
  routing?: RoutingStore,
) => {
  const router = Router();

  router.use(
    "/:teamId/routing",
    createRoutingPoliciesRouter(providers, routing),
  );

  router.use("/:teamId/budget", createBudgetsRouter(budgets));

  router.post("/", createTeamController(store));
  router.use("/:teamId/keys", createApiKeyRouter(store));

  return router;
};
