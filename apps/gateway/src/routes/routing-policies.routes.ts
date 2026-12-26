import { Router } from "express";
import type { RoutingStore } from "@tomato/database";
import type { LLMProvider } from "../providers/provider.types.js";
import { routingPolicyController } from "../controllers/routing-policies.controller.js";

export const createRoutingPoliciesRouter = (
  providers: readonly LLMProvider[],
  store?: RoutingStore,
) => {
  const router = Router({ mergeParams: true });

  router.get("/", routingPolicyController("get", providers, store));
  router.put("/", routingPolicyController("configure", providers, store));

  return router;
};
