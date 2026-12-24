import express, { type ErrorRequestHandler, type Express } from "express";
import { randomUUID } from "node:crypto";
import type {
  ApiErrorResponse,
  HealthResponse,
  ReadinessResponse,
} from "@tomato/contracts";
import type { IdentityStore } from "@tomato/database";
import { registerIdentity } from "./identity.js";
import type { GatewayConfig } from "./config.js";

export const buildApp = (
  config: GatewayConfig,
  store?: IdentityStore,
): Express => {
  const app = express();

  app.disable("x-powered-by");
  app.disable("etag");
  app.use((request, reply, next) => {
    request.requestId = randomUUID();
    request.identity = null;
    reply.setHeader("x-request-id", request.requestId);
    next();
  });

  app.get("/healthz", (_request, reply) => {
    const body: HealthResponse = { status: "ok", service: "gateway" };

    reply.json(body);
  });

  app.get("/readyz", (_request, reply) => {
    const body: ReadinessResponse = {
      status: "not_ready",
      reason: "inference_not_configured",
    };

    reply.status(503).json(body);
  });

  registerIdentity(app, config, store);
  app.use((_request, reply) => {
    const body: ApiErrorResponse = {
      error: {
        message: "Endpoint not found",
        type: "invalid_request_error",
        code: "not_found",
        param: null,
      },
    };

    reply.status(404).json(body);
  });

  const errorHandler: ErrorRequestHandler = (
    error: unknown,
    request,
    reply,
    next,
  ) => {
    if (reply.headersSent) {
      next(error);
      return;
    }

    const candidate =
      typeof error === "object" && error !== null
        ? "statusCode" in error
          ? error.statusCode
          : "status" in error
            ? error.status
            : undefined
        : undefined;
    const status =
      typeof candidate === "number" &&
      Number.isInteger(candidate) &&
      candidate >= 400 &&
      candidate < 500
        ? candidate
        : 500;

    // No automatic request logging, raw URLs, bodies, headers, or driver errors.
    if (status === 500 && config.LOG_LEVEL !== "silent")
      console.error(
        JSON.stringify({
          event: "request_failed",
          requestId: request.requestId,
        }),
      );

    const body: ApiErrorResponse = {
      error: {
        message: status === 500 ? "Internal server error" : "Invalid request",
        type: status === 500 ? "server_error" : "invalid_request_error",
        code: status === 500 ? "internal_error" : "invalid_request",
        param: null,
      },
    };

    reply.status(status).json(body);
  };

  app.use(errorHandler);
  return app;
};
