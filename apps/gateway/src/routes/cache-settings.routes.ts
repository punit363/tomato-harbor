import { Router } from "express";
import type { CacheSettingsStore } from "@tomato/database";
import { cacheSettingsController } from "../controllers/cache-settings.controller.js";

export const createCacheSettingsRouter = (store?: CacheSettingsStore) => {
  const router = Router({ mergeParams: true });

  router.get("/", cacheSettingsController("get", store));
  router.put("/", cacheSettingsController("configure", store));

  return router;
};
