import { z } from "zod";
import {
  promptNameSchema,
  promptPromotionInputSchema,
  promptVersionPathSchema,
} from "@tomato/contracts";
import type { PromptTemplateStore } from "@tomato/database";
import type { RequestHandler } from "express";

export const promptProductionController =
  (
    operation: "get" | "set" | "history",
    store?: PromptTemplateStore,
  ): RequestHandler =>
  async (request, reply) => {
    reply.header("cache-control", "no-store");

    const params = z
      .object({ teamId: z.uuid(), name: promptNameSchema })
      .safeParse(request.params);
    const query = z
      .strictObject({ after: promptVersionPathSchema.optional() })
      .safeParse(request.query);
    const body =
      operation === "set"
        ? promptPromotionInputSchema.safeParse(request.body)
        : undefined;

    if (
      !params.success ||
      !query.success ||
      (operation !== "history" && Object.keys(request.query).length) ||
      (body && !body.success)
    ) {
      reply.status(400).json({ error: { code: "invalid_prompt_promotion" } });

      return;
    }

    try {
      if (
        !store?.getProduction ||
        !store.setProduction ||
        !store.listPromotions
      )
        throw new Error();

      if (operation === "history") {
        reply.json(
          await store.listPromotions(
            params.data.teamId,
            params.data.name,
            query.data.after,
          ),
        );

        return;
      }

      const saved = body?.success
        ? await store.setProduction(
            params.data.teamId,
            params.data.name,
            body.data,
          )
        : await store.getProduction(params.data.teamId, params.data.name);

      if (saved === "conflict") {
        reply
          .status(409)
          .json({ error: { code: "prompt_production_conflict" } });

        return;
      }

      if (!saved) {
        reply.status(404).json({ error: { code: "prompt_version_not_found" } });

        return;
      }

      // Operational metadata only; immutable source remains on the version endpoint.
      reply.json({
        name: saved.name,
        version: saved.version,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
      });
    } catch {
      reply.status(503).json({ error: { code: "prompt_storage_unavailable" } });
    }
  };
