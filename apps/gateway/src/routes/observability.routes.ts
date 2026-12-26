import { Router } from "express";
import type { ObservabilityStore } from "@tomato/database";
import {
  searchTraces,
  showSummary,
  showTeamSpend,
  showTimeline,
} from "../controllers/observability.controller.js";

export const createObservabilityRouter = (store?: ObservabilityStore) => {
  const router = Router();

  router.get("/traces", searchTraces(store));
  router.get("/traces/:requestId", showTimeline(store));
  router.get("/observability/summary", showSummary(store));
  router.get("/observability/spend", showTeamSpend(store));

  return router;
};
