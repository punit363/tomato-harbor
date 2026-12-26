import type { RequestHandler, Response } from "express";
import { z } from "zod";
import { cacheSettingsSchema } from "@tomato/contracts";
import { CacheSettingsError, type CacheSettingsStore } from "@tomato/database";

const writeSchema = cacheSettingsSchema.extend({
  expectedRevision: z.number().int().min(0).max(2147483646),
});

const fail = (reply: Response, status: number, code: string) => {
  reply.status(status).json({
    error: {
      message:
        status >= 500
          ? "Cache settings storage is unavailable."
          : "Cache settings could not be processed.",
      type: status >= 500 ? "server_error" : "invalid_request_error",
      code,
      param: null,
    },
  });
};

export const cacheSettingsController =
  (
    operation: "get" | "configure",
    store?: CacheSettingsStore,
  ): RequestHandler =>
  async (request, reply) => {
    reply.header("cache-control", "no-store");

    const teamId = z.uuid().safeParse(request.params.teamId);
    const body =
      operation === "configure"
        ? writeSchema.safeParse(request.body)
        : undefined;

    if (
      !teamId.success ||
      (body && !body.success) ||
      Object.keys(request.query).length
    ) {
      fail(reply, 400, "invalid_cache_settings");

      return;
    }

    if (!store) {
      fail(reply, 503, "cache_settings_unavailable");

      return;
    }

    try {
      const result = body?.success
        ? await store.configure(
            teamId.data.toLowerCase(),
            body.data.expectedRevision,
            {
              ttlSeconds: body.data.ttlSeconds,
              minSimilarity: body.data.minSimilarity,
            },
          )
        : await store.get(teamId.data.toLowerCase());

      if (!result) {
        fail(reply, 404, "cache_settings_team_not_found");

        return;
      }

      reply.json({ ...result, inference_enforced: true });
    } catch (error) {
      if (error instanceof CacheSettingsError)
        fail(
          reply,
          error.code === "cache_settings_revision_conflict"
            ? 409
            : error.code === "cache_settings_unavailable"
              ? 503
              : 400,
          error.code,
        );
      else fail(reply, 503, "cache_settings_unavailable");
    }
  };
