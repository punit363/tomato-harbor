import type { RequestHandler } from "express";
import type { IdentityStore } from "@tomato/database";
import { generateKey } from "../services/api-keys.service.js";
import { teamInput } from "../validation/identity.schemas.js";

export const createTeamController =
  (store?: IdentityStore): RequestHandler =>
  async (request, reply) => {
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
  };
