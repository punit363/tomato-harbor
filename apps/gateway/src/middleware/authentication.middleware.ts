import { isOperatorRead } from "../operator/paths.js";
import { timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import type { IdentityStore } from "@tomato/database";
import type { GatewayConfig } from "../config.js";
import { digestKey } from "../services/api-keys.service.js";
import { authenticationFailure } from "../utils/responses.js";

const matches = (token: string, configured: string | undefined) =>
  !!configured &&
  timingSafeEqual(
    Buffer.from(digestKey(token), "hex"),
    Buffer.from(digestKey(configured), "hex"),
  );

const bearer = (value: string | undefined) =>
  value?.match(/^Bearer ([^\s,]+)$/i)?.[1];

export const createAuthenticationMiddleware =
  (
    role: "admin" | "team",
    config: GatewayConfig,
    store?: IdentityStore,
  ): RequestHandler =>
  async (request, reply, next) => {
    reply.header("cache-control", "no-store");
    const token = bearer(request.headers.authorization);

    if (role === "admin") {
      const operator = isOperatorRead(request.method, request.path);
      const readKey = operator ? config.MCP_READ_API_KEY : undefined;

      if (!config.ADMIN_API_KEY && !readKey)
        return authenticationFailure(reply, 503, "admin_not_configured");

      if (
        !token ||
        (!matches(token, config.ADMIN_API_KEY) && !matches(token, readKey))
      )
        return authenticationFailure(reply, 401, "invalid_api_key");

      if (!store)
        return authenticationFailure(reply, 503, "authentication_unavailable");

      next();
      return;
    }

    if (!token || !/^tm_[A-Za-z0-9_-]{43}$/.test(token))
      return authenticationFailure(reply, 401, "invalid_api_key");

    if (!store)
      return authenticationFailure(reply, 503, "authentication_unavailable");

    try {
      const chat =
        request.method === "POST" &&
        /^\/chat\/completions\/?$/i.test(request.path);

      request.identity =
        (await store.authenticate(digestKey(token), chat)) ?? null;
    } catch {
      return authenticationFailure(reply, 503, "authentication_unavailable");
    }

    if (
      !request.identity ||
      (request.identity.contest && !config.ENABLE_EVAL_HOOKS)
    )
      return authenticationFailure(reply, 401, "invalid_api_key");

    next();
  };
