import Fastify, { LogController } from "fastify";
import { randomUUID } from "node:crypto";
import type {
  ApiErrorResponse,
  HealthResponse,
  ReadinessResponse,
} from "@tomato/contracts";
import type { IdentityStore } from "@tomato/database";
import { registerIdentity } from "./identity.js";
import type { GatewayConfig } from "./config.js";

export function buildApp(config: GatewayConfig, store?: IdentityStore) {
  const app = Fastify({
    bodyLimit: 1_048_576,
    requestTimeout: 30_000,
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    logController: new LogController({ disableRequestLogging: true }),
    logger: {
      level: config.LOG_LEVEL,
      serializers: {
        // Do not log URLs, headers, bodies, provider payloads or arbitrary errors.
        req: () => ({}),
        res: (response) => ({ statusCode: response.statusCode }),
        err: () => ({
          type: "Error",
          message: "Internal gateway error",
          stack: "",
        }),
      },
    },
  });

  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  app.get("/healthz", async (): Promise<HealthResponse> => ({
    status: "ok",
    service: "gateway",
  }));
  app.get("/readyz", async (_request, reply) => {
    // Process liveness is separate from inference readiness.
    const body: ReadinessResponse = {
      status: "not_ready",
      reason: "inference_not_configured",
    };
    return reply.code(503).send(body);
  });

  registerIdentity(app, config, store);

  app.setNotFoundHandler((_request, reply) => {
    const body: ApiErrorResponse = {
      error: {
        message: "Endpoint not found",
        type: "invalid_request_error",
        code: "not_found",
        param: null,
      },
    };
    return reply.code(404).send(body);
  });
  app.setErrorHandler((error, request, reply) => {
    const status =
      typeof error === "object" &&
      error !== null &&
      "statusCode" in error &&
      typeof error.statusCode === "number" &&
      error.statusCode >= 400 &&
      error.statusCode < 500
        ? error.statusCode
        : 500;
    if (status === 500)
      request.log.error({ event: "request_failed", requestId: request.id });
    const body: ApiErrorResponse = {
      error: {
        message: status === 500 ? "Internal server error" : "Invalid request",
        type: status === 500 ? "server_error" : "invalid_request_error",
        code: status === 500 ? "internal_error" : "invalid_request",
        param: null,
      },
    };
    return reply.code(status).send(body);
  });
  return app;
}
