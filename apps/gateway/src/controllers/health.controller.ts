import type { RequestHandler } from "express";
import type { HealthResponse, ReadinessResponse } from "@tomato/contracts";

export const showHealth: RequestHandler = (_request, reply) => {
  const body: HealthResponse = { status: "ok", service: "gateway" };

  reply.json(body);
};

export const showReadiness: RequestHandler = (_request, reply) => {
  const body: ReadinessResponse = {
    status: "not_ready",
    reason: "inference_not_configured",
  };

  reply.status(503).json(body);
};
