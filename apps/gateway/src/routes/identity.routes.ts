import { Router } from "express";
import { showIdentity } from "../controllers/identity.controller.js";

export const createIdentityRouter = () => {
  const router = Router();

  router.get("/auth/me", showIdentity);

  return router;
};
