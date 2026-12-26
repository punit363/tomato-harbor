import type { RequestHandler, Response } from "express";
import { z } from "zod";
import { routingConfigurationSchema } from "@tomato/contracts";
import { RoutingPolicyError, type RoutingStore } from "@tomato/database";
import type { LLMProvider } from "../providers/provider.types.js";

const writeSchema = z.strictObject({
  expectedRevision: z.number().int().min(0).max(2147483646),
  config: routingConfigurationSchema,
});

const fail = (reply: Response, status: number, code: string) => {
  reply.status(status).json({
    error: {
      message:
        status >= 500
          ? "Routing storage is unavailable."
          : "Routing configuration could not be processed.",
      type: status >= 500 ? "server_error" : "invalid_request_error",
      code,
      param: null,
    },
  });
};

export const routingPolicyController =
  (
    operation: "get" | "configure",
    providers: readonly LLMProvider[],
    store?: RoutingStore,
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
      fail(reply, 400, "invalid_routing_configuration");

      return;
    }

    if (!store) {
      fail(reply, 503, "routing_unavailable");

      return;
    }

    if (body?.success) {
      const policies = [
        body.data.config.defaultPolicy,
        ...body.data.config.routes.map((route) => route.policy),
      ];

      if (
        policies.some((policy) =>
          policy.candidates.some(
            (candidate) =>
              !providers.some(
                (provider) =>
                  provider.name === candidate.provider &&
                  provider.model === candidate.model,
              ),
          ),
        )
      ) {
        fail(reply, 400, "routing_unknown_model");

        return;
      }
    }

    try {
      const result = body?.success
        ? await store.configure(
            teamId.data.toLowerCase(),
            body.data.expectedRevision,
            body.data.config,
          )
        : await store.get(teamId.data.toLowerCase());

      if (!result) {
        fail(reply, 404, "routing_team_not_found");

        return;
      }

      reply.json({ ...result, inference_enforced: true });
    } catch (error) {
      if (error instanceof RoutingPolicyError) {
        fail(
          reply,
          error.code === "routing_revision_conflict" ? 409 : 400,
          error.code,
        );

        return;
      }

      fail(reply, 503, "routing_unavailable");
    }
  };
