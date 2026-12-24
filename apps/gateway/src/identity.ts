import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  json,
  type Express,
  type Response,
  type RequestHandler,
} from "express";
import type { IdentityStore, Identity } from "@tomato/database";
import { z } from "zod";
import type { GatewayConfig } from "./config.js";

declare module "express-serve-static-core" {
  interface Request {
    identity: Identity | null;
    requestId: string;
  }
}

export const digestKey = (key: string) => {
  return createHash("sha256").update(key).digest("hex");
};

export const generateKey = () => {
  const apiKey = `tm_${randomBytes(32).toString("base64url")}`;

  return { apiKey, digest: digestKey(apiKey), prefix: apiKey.slice(0, 11) };
};

const bearer = (value: string | undefined) => {
  return value?.match(/^Bearer ([^\s,]+)$/i)?.[1];
};

const keyInput = z
  .object({
    name: z.string().trim().min(1).max(100).default("Default"),
    rpm: z.number().int().min(0).max(2147483647).nullable().default(60),
  })
  .strict();
const teamInput = keyInput.extend({ name: z.string().trim().min(1).max(100) });
const params = z.object({ teamId: z.uuid(), keyId: z.uuid().optional() });

export const registerIdentity = (
  app: Express,
  config: GatewayConfig,
  store?: IdentityStore,
) => {
  const failure = (reply: Response, status: number, code: string) => {
    reply.header("cache-control", "no-store");
    if (status === 401)
      reply.header("www-authenticate", 'Bearer realm="tomato"');

    return reply.status(status).json({
      error: {
        message:
          status === 401
            ? "Invalid API key"
            : status === 503
              ? "Authentication service unavailable"
              : "Resource not found",
        type:
          status === 401
            ? "authentication_error"
            : status === 503
              ? "server_error"
              : "invalid_request_error",
        code,
        param: null,
      },
    });
  };

  const authenticate =
    (admin: boolean): RequestHandler =>
    async (request, reply, next) => {
      reply.header("cache-control", "no-store");
      const token = bearer(request.headers.authorization);

      if (admin) {
        if (!config.ADMIN_API_KEY)
          return failure(reply, 503, "admin_not_configured");

        if (
          !token ||
          !timingSafeEqual(
            Buffer.from(digestKey(token), "hex"),
            Buffer.from(digestKey(config.ADMIN_API_KEY), "hex"),
          )
        )
          return failure(reply, 401, "invalid_api_key");

        if (!store) return failure(reply, 503, "authentication_unavailable");

        next();
        return;
      }

      if (!token || !/^tm_[A-Za-z0-9_-]{43}$/.test(token))
        return failure(reply, 401, "invalid_api_key");

      if (!store) return failure(reply, 503, "authentication_unavailable");

      try {
        request.identity = (await store.authenticate(digestKey(token))) ?? null;
      } catch {
        return failure(reply, 503, "authentication_unavailable");
      }

      if (!request.identity) return failure(reply, 401, "invalid_api_key");

      next();
    };

  // Authenticate before parsing bodies. Mount paths also protect future routes.
  app.use("/api/admin", authenticate(true));
  app.use("/v1", authenticate(false));
  app.use(json({ limit: 1_048_576 }));
  app.get("/v1/auth/me", (request, reply) => reply.json(request.identity));

  app.post("/api/admin/teams", async (request, reply) => {
    const body = teamInput.safeParse(request.body);

    if (!body.success)
      return reply.status(400).json({
        error: {
          message: "Invalid team configuration",
          type: "invalid_request_error",
          code: "invalid_request",
          param: null,
        },
      });

    const key = generateKey();
    const created = await store!.createTeam(body.data.name, {
      digest: key.digest,
      prefix: key.prefix,
      name: "Default",
      rpm: body.data.rpm,
    });

    return reply
      .status(201)
      .json({ ...created, api_key: key.apiKey, prefix: key.prefix });
  });

  app.post("/api/admin/teams/:teamId/keys", async (request, reply) => {
    const path = params.safeParse(request.params),
      body = keyInput.safeParse(request.body ?? {});

    if (!path.success || !body.success)
      return reply.status(400).json({
        error: {
          message: "Invalid key configuration",
          type: "invalid_request_error",
          code: "invalid_request",
          param: null,
        },
      });

    const key = generateKey();
    const keyId = await store!.issueKey(path.data.teamId, {
      ...body.data,
      digest: key.digest,
      prefix: key.prefix,
    });

    if (!keyId) return failure(reply, 404, "not_found");

    return reply.status(201).json({
      teamId: path.data.teamId,
      keyId,
      api_key: key.apiKey,
      prefix: key.prefix,
    });
  });

  app.post(
    "/api/admin/teams/:teamId/keys/:keyId/rotate",
    async (request, reply) => {
      const path = params.required().safeParse(request.params),
        body = keyInput.safeParse(request.body ?? {});

      if (!path.success || !body.success)
        return reply.status(400).json({
          error: {
            message: "Invalid key configuration",
            type: "invalid_request_error",
            code: "invalid_request",
            param: null,
          },
        });

      const key = generateKey();
      const keyId = await store!.rotateKey(path.data.teamId, path.data.keyId, {
        ...body.data,
        digest: key.digest,
        prefix: key.prefix,
      });

      if (!keyId) return failure(reply, 404, "not_found");

      return reply.status(201).json({
        teamId: path.data.teamId,
        keyId,
        api_key: key.apiKey,
        prefix: key.prefix,
      });
    },
  );

  app.delete("/api/admin/teams/:teamId/keys/:keyId", async (request, reply) => {
    const path = params.required().safeParse(request.params);

    if (!path.success)
      return reply.status(400).json({
        error: {
          message: "Invalid identifier",
          type: "invalid_request_error",
          code: "invalid_request",
          param: null,
        },
      });

    if (!(await store!.revokeKey(path.data.teamId, path.data.keyId)))
      return failure(reply, 404, "not_found");

    return reply.status(204).send();
  });
};
