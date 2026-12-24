import { Router } from "express";
import { showHealth, showReadiness } from "../controllers/health.controller.js";

export const createHealthRouter = () => {
  const router = Router();

  router.get("/healthz", showHealth);
  router.get("/readyz", showReadiness);

  return router;
};
