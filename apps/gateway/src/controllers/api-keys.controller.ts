import type { RequestHandler } from "express";
import type { IdentityStore } from "@tomato/database";
import { generateKey } from "../services/api-keys.service.js";
import { authenticationFailure } from "../utils/responses.js";
import { keyInput, keyParams } from "../validation/identity.schemas.js";

export const createApiKeyControllers = (
  store?: IdentityStore,
): Record<"issueKey" | "rotateKey" | "revokeKey", RequestHandler> => {
  const issueKey: RequestHandler = async (request, reply) => {
    const path = keyParams.safeParse(request.params),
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

    if (!keyId) return authenticationFailure(reply, 404, "not_found");

    return reply.status(201).json({
      teamId: path.data.teamId,
      keyId,
      api_key: key.apiKey,
      prefix: key.prefix,
    });
  };

  const rotateKey: RequestHandler = async (request, reply) => {
    const path = keyParams.required().safeParse(request.params),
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

    if (!keyId) return authenticationFailure(reply, 404, "not_found");

    return reply.status(201).json({
      teamId: path.data.teamId,
      keyId,
      api_key: key.apiKey,
      prefix: key.prefix,
    });
  };

  const revokeKey: RequestHandler = async (request, reply) => {
    const path = keyParams.required().safeParse(request.params);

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
      return authenticationFailure(reply, 404, "not_found");

    return reply.status(204).send();
  };

  return { issueKey, rotateKey, revokeKey };
};
