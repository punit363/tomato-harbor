import { Router } from "express";
import type { IdentityStore } from "@tomato/database";
import { createTeamController } from "../controllers/teams.controller.js";
import { createApiKeyRouter } from "./api-keys.routes.js";

export const createTeamsRouter = (store?: IdentityStore) => {
  const router = Router();

  router.post("/", createTeamController(store));
  router.use("/:teamId/keys", createApiKeyRouter(store));

  return router;
};
