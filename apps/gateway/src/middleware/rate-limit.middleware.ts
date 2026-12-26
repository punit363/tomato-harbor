import type { RequestHandler } from "express";
import type { RateLimitStore } from "../rate-limits/rate-limit.types.js";

export const createRateLimitMiddleware =
  (store: RateLimitStore): RequestHandler =>
  async (request, reply, next) => {
    const identity = request.identity;

    reply.header("cache-control", "no-store");

    if (!identity) {
      reply.status(401).json({
        error: {
          message: "Invalid API key",
          type: "authentication_error",
          code: "invalid_api_key",
          param: null,
        },
      });
      return;
    }

    try {
      const decision =
        identity.rpm === null
          ? { allowed: true, retryAfterMs: 0 }
          : identity.rpm === 0
            ? { allowed: false, retryAfterMs: 0 }
            : await store.consume(identity);

      if (reply.destroyed || request.aborted) return;

      if (decision.allowed) {
        next();
        return;
      }

      if (decision.retryAfterMs > 0) {
        reply.header(
          "retry-after",
          String(Math.ceil(decision.retryAfterMs / 1000)),
        );
      }

      reply.status(429).json({
        error: {
          message:
            identity.rpm === 0
              ? "Inference is disabled for this API key."
              : "API key requests-per-minute limit exceeded.",
          type: "rate_limit_error",
          code: "rate_limit_exceeded",
          param: null,
        },
      });
    } catch {
      if (reply.destroyed || request.aborted) return;

      reply.status(503).json({
        error: {
          message: "Request rate limit service unavailable.",
          type: "server_error",
          code: "rate_limit_unavailable",
          param: null,
        },
      });
    }
  };
