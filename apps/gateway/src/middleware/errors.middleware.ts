import type { ErrorRequestHandler, RequestHandler } from "express";
import type { ApiErrorResponse } from "@tomato/contracts";
import type { GatewayConfig } from "../config.js";

export const notFound: RequestHandler = (_request, reply) => {
  const body: ApiErrorResponse = {
    error: {
      message: "Endpoint not found",
      type: "invalid_request_error",
      code: "not_found",
      param: null,
    },
  };

  reply.status(404).json(body);
};

export const createErrorHandler =
  (config: GatewayConfig): ErrorRequestHandler =>
  (error: unknown, request, reply, next) => {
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
