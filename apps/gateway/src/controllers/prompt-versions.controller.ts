import { z } from "zod";
import {
  compilePrompt,
  promptNameSchema,
  promptVersionPathSchema,
  promptVersionInputSchema,
  PromptTemplateError,
} from "@tomato/contracts";
import type { PromptTemplateStore } from "@tomato/database";
import type { RequestHandler } from "express";

export const promptVersionController =
  (
    operation: "create" | "get" | "list",
    store?: PromptTemplateStore,
  ): RequestHandler =>
  async (request, reply) => {
    reply.header("cache-control", "no-store");

    const params = z
      .object({
        teamId: z.uuid(),
        name: promptNameSchema,
        version: promptVersionPathSchema.optional(),
      })
      .safeParse(request.params);
    const body =
      operation === "create"
        ? promptVersionInputSchema.safeParse(request.body)
        : undefined;
    const query = z
      .strictObject({ after: promptVersionPathSchema.optional() })
      .safeParse(request.query);

    if (
      !params.success ||
      !query.success ||
      (operation !== "list" && Object.keys(request.query).length) ||
      (operation === "get" && params.data.version === undefined) ||
      (body && !body.success)
    ) {
      reply.status(400).json({ error: { code: "invalid_prompt_version" } });

      return;
    }

    try {
      if (!store?.addVersion || !store.getVersion || !store.listVersions)
        throw new Error();

      if (body?.success) {
        compilePrompt(body.data.template);

        const saved = await store.addVersion(
          params.data.teamId,
          params.data.name,
          body.data.expectedLatestVersion,
          body.data.template,
        );

        if (saved === "conflict") {
          reply
            .status(409)
            .json({ error: { code: "prompt_version_conflict" } });

          return;
        }
        if (!saved) {
          reply.status(404).json({ error: { code: "prompt_not_found" } });

          return;
        }

        reply.status(201).json({
          ...saved,
          variables: compilePrompt(saved.template).variables,
        });

        return;
      }

      if (operation === "list") {
        reply.json(
          await store.listVersions(
            params.data.teamId,
            params.data.name,
            query.data.after,
          ),
        );

        return;
      }

      const saved = await store.getVersion(
        params.data.teamId,
        params.data.name,
        params.data.version!,
      );

      if (!saved) {
        reply.status(404).json({ error: { code: "prompt_version_not_found" } });

        return;
      }

      reply.json({
        ...saved,
        variables: compilePrompt(saved.template).variables,
      });
    } catch (error) {
      reply.status(error instanceof PromptTemplateError ? 400 : 503).json({
        error: {
          code:
            error instanceof PromptTemplateError
              ? error.code
              : "prompt_storage_unavailable",
        },
      });
    }
  };
