import { promptProductionController } from "../controllers/prompt-production.controller.js";
import { promptVersionController } from "../controllers/prompt-versions.controller.js";
import { Router } from "express";
import type { PromptTemplateStore } from "@tomato/database";
import { promptTemplateController } from "../controllers/prompt-templates.controller.js";

export const createPromptTemplateRouter = (store?: PromptTemplateStore) => {
  const router = Router({ mergeParams: true });

  router.post("/", promptTemplateController("create", store));
  router.get("/", promptTemplateController("list", store));
  router.post("/:name/versions", promptVersionController("create", store));
  router.get("/:name/versions", promptVersionController("list", store));
  router.get("/:name/versions/:version", promptVersionController("get", store));

  router.get("/:name/production", promptProductionController("get", store));
  router.put("/:name/production", promptProductionController("set", store));
  router.get("/:name/promotions", promptProductionController("history", store));

  router.get("/:name", promptTemplateController("get", store));

  return router;
};
