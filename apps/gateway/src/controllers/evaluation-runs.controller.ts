import { z } from "zod";
import { evaluationRunInputSchema } from "@tomato/contracts";
import type { EvaluationApiStore } from "@tomato/database";
import type { LLMProvider } from "../providers/provider.types.js";
import type { RequestHandler } from "express";

const cursor = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,2})$/)
  .refine((value) => value.trim() === value)
  .transform(Number)
  .pipe(z.number().int().min(0).max(199));

export const evaluationRunsController =
  (
    operation: "create" | "get" | "list" | "results" | "report",
    store: EvaluationApiStore | undefined,
    providers: readonly LLMProvider[],
    scope: "team" | "admin" = "team",
  ): RequestHandler =>
  async (request, reply) => {
    reply.header("cache-control", "no-store");

    const team = z
      .uuid()
      .safeParse(
        scope === "admin" ? request.params.teamId : request.identity?.teamId,
      );
    const id = z.uuid().optional().safeParse(request.params.runId);
    const query = (
      operation === "results"
        ? z.strictObject({ after: cursor.optional() })
        : z.strictObject({ after: z.uuid().optional() })
    ).safeParse(request.query);
    const body =
      operation === "create"
        ? evaluationRunInputSchema.safeParse(request.body)
        : undefined;

    if (
      !team.success ||
      !id.success ||
      !query.success ||
      ((operation === "get" ||
        operation === "create" ||
        operation === "report") &&
        Object.keys(request.query).length) ||
      (body && !body.success)
    ) {
      reply.status(400).json({ error: { code: "invalid_evaluation_request" } });

      return;
    }

    try {
      if (!store) throw new Error();

      const teamId = team.data.toLowerCase();

      if (body?.success && scope === "team") {
        if (
          body.data.targets.some(
            (target) =>
              !providers.some(
                (provider) =>
                  provider.name === target.provider &&
                  provider.model === target.model,
              ),
          )
        ) {
          reply
            .status(400)
            .json({ error: { code: "evaluation_model_unavailable" } });

          return;
        }

        const result = await store.create(
          teamId,
          request.identity!.keyId,
          body.data,
        );

        if (typeof result === "string") {
          const status =
            result === "conflict"
              ? 409
              : result === "limited"
                ? 429
                : result === "invalid_prompt"
                  ? 400
                  : 404;

          if (status === 429) reply.header("retry-after", "30");

          reply
            .status(status)
            .json({ error: { code: `evaluation_${result}` } });

          return;
        }

        const statusUrl = `/v1/evaluations/${result.id}`;

        reply
          .status(202)
          .header("location", statusUrl)
          .json({ runId: result.id, created: result.created, statusUrl });

        return;
      }

      if (operation === "list") {
        reply.json(
          await store.list(teamId, query.data.after as string | undefined),
        );

        return;
      }

      const result =
        operation === "report"
          ? await store.report(teamId, id.data!)
          : operation === "get"
            ? await store.get(teamId, id.data!)
            : await store.results(
                teamId,
                id.data!,
                query.data.after as number | undefined,
              );

      if (!result) {
        reply.status(404).json({ error: { code: "evaluation_not_found" } });

        return;
      }

      reply.json(result);
    } catch {
      reply
        .status(503)
        .json({ error: { code: "evaluation_store_unavailable" } });
    }
  };
