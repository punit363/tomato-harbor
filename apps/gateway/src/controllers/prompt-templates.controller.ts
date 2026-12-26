import { z } from "zod";
import {
  compilePrompt,
  renderPrompt,
  PromptTemplateError,
  promptNameSchema,
  promptTemplateInputSchema,
  promptVersionSchema,
} from "@tomato/contracts";
import type {
  PromptTemplateStore,
  StoredPromptProduction,
} from "@tomato/database";
import type { RequestHandler } from "express";

export const promptTemplateController =
  (
    operation: "create" | "get" | "list" | "render",
    store?: PromptTemplateStore,
  ): RequestHandler =>
  async (request, reply) => {
    reply.header("cache-control", "no-store");

    const team = z
      .uuid()
      .safeParse(
        operation === "render"
          ? request.identity?.teamId
          : request.params.teamId,
      );
    const name =
      operation === "get" || operation === "render"
        ? promptNameSchema.safeParse(request.params.name)
        : undefined;
    const query = z
      .strictObject({ after: promptNameSchema.optional() })
      .safeParse(request.query);
    const body =
      operation === "create"
        ? promptTemplateInputSchema.safeParse(request.body)
        : undefined;
    const renderBody =
      operation === "render"
        ? z
            .strictObject({
              variables: z.record(z.string(), z.string()),
              version: promptVersionSchema.optional(),
            })
            .safeParse(request.body)
        : undefined;

    if (
      !team.success ||
      (name && !name.success) ||
      !query.success ||
      (operation !== "list" && Object.keys(request.query).length > 0) ||
      (body && !body.success) ||
      (renderBody && !renderBody.success)
    ) {
      reply.status(400).json({ error: { code: "invalid_prompt_request" } });

      return;
    }

    try {
      if (!store) throw new Error();

      if (operation === "create" && body?.success) {
        const compiled = compilePrompt(body.data.template);
        const saved = await store.create(team.data, body.data);

        if (saved === "conflict") {
          reply.status(409).json({ error: { code: "prompt_name_conflict" } });

          return;
        }

        if (!saved) {
          reply.status(404).json({ error: { code: "prompt_team_not_found" } });

          return;
        }

        reply.status(201).json({ ...saved, variables: compiled.variables });

        return;
      }

      if (operation === "list") {
        reply.json(await store.list(team.data, query.data.after));

        return;
      }

      const requestedVersion = renderBody?.success
        ? renderBody.data.version
        : undefined;

      if (
        operation === "render" &&
        requestedVersion === undefined &&
        !store.getProduction
      )
        throw new Error();

      if (requestedVersion !== undefined && !store.getVersion)
        throw new Error();

      const saved =
        requestedVersion !== undefined
          ? await store.getVersion!(team.data, name!.data!, requestedVersion)
          : operation === "render"
            ? await store.getProduction!(team.data, name!.data!)
            : await store.get(team.data, name!.data!);

      if (!saved) {
        reply.status(404).json({ error: { code: "prompt_not_found" } });

        return;
      }

      if (operation === "render" && renderBody?.success) {
        reply.json({
          name: saved.name,
          version:
            requestedVersion ?? (saved as StoredPromptProduction).version,
          ...(requestedVersion === undefined
            ? { productionRevision: (saved as StoredPromptProduction).revision }
            : {}),
          ...renderPrompt(saved.template, renderBody.data.variables),
        });

        return;
      }

      reply.json({
        ...saved,
        variables: compilePrompt(saved.template).variables,
      });
    } catch (error) {
      const known = error instanceof PromptTemplateError;

      reply.status(known ? 400 : 503).json({
        error: { code: known ? error.code : "prompt_storage_unavailable" },
      });
    }
  };
