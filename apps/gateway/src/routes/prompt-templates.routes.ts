import { Router } from "express";
import type { PromptTemplateStore } from "@tomato/database";
import { promptTemplateController } from "../controllers/prompt-templates.controller.js";

export const createPromptTemplateRouter = (store?: PromptTemplateStore) => {
  const router = Router({ mergeParams: true });

  router.post("/", promptTemplateController("create", store));
  router.get("/", promptTemplateController("list", store));
  router.get("/:name", promptTemplateController("get", store));

  return router;
};
