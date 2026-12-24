import { Router } from "express";
import type { IdentityStore } from "@tomato/database";
import { createApiKeyControllers } from "../controllers/api-keys.controller.js";

export const createApiKeyRouter = (store?: IdentityStore) => {
  const router = Router({ mergeParams: true });
  const { issueKey, rotateKey, revokeKey } = createApiKeyControllers(store);

  router.post("/", issueKey);
  router.post("/:keyId/rotate", rotateKey);
  router.delete("/:keyId", revokeKey);

  return router;
};
