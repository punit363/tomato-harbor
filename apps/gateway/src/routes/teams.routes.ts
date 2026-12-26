import { createCacheSettingsRouter } from "./cache-settings.routes.js";
import type { CacheSettingsStore } from "@tomato/database";
import { createTopicPoliciesRouter } from "./topic-policies.routes.js";
import type { LLMProvider } from "../providers/provider.types.js";
import { createRoutingPoliciesRouter } from "./routing-policies.routes.js";
import { Router } from "express";
import type {
  BudgetStore,
  IdentityStore,
  RoutingStore,
  TopicPolicyStore,
} from "@tomato/database";
import { createTeamController } from "../controllers/teams.controller.js";
import { createApiKeyRouter } from "./api-keys.routes.js";

import { createBudgetsRouter } from "./budgets.routes.js";

export const createTeamsRouter = (
  store?: IdentityStore,
  budgets?: BudgetStore,
  providers: readonly LLMProvider[] = [],
  routing?: RoutingStore,
  topics?: TopicPolicyStore,
  cacheSettings?: CacheSettingsStore,
) => {
  const router = Router();

  router.use("/:teamId/cache", createCacheSettingsRouter(cacheSettings));

  router.use("/:teamId/guardrails/topics", createTopicPoliciesRouter(topics));

  router.use(
    "/:teamId/routing",
    createRoutingPoliciesRouter(providers, routing),
  );

  router.use("/:teamId/budget", createBudgetsRouter(budgets));

  router.post("/", createTeamController(store));
  router.use("/:teamId/keys", createApiKeyRouter(store));

  return router;
};
