import { Router } from "express";
import type { PricingCatalog } from "../pricing/pricing-catalog.js";
import {
  createPricingQuote,
  showPricing,
} from "../controllers/pricing.controller.js";

export const createPricingRouter = (catalog?: PricingCatalog) => {
  const router = Router();

  router.get("/", showPricing(catalog));
  router.post("/quote", createPricingQuote(catalog));

  return router;
};
