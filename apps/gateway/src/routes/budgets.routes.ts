import { Router } from "express";
import type { BudgetStore } from "@tomato/database";
import { createBudgetController } from "../controllers/budgets.controller.js";

export const createBudgetsRouter = (store?: BudgetStore) => {
  const router = Router({ mergeParams: true });

  router.get("/", createBudgetController("get", store));
  router.put("/", createBudgetController("configure", store));

  return router;
};
