import { Router, type RequestHandler } from "express";
import type { ObservabilityStore, OperatorAnalytics } from "@tomato/database";
import { z } from "zod";
import type { RedisCommands } from "../redis/redis.types.js";
import type { LLMProvider } from "../providers/provider.types.js";
import {
  resolveWindow,
  windowSchema,
} from "../observability/observability.schemas.js";
import { readProviderCircuits } from "./provider-health.js";
import type { OperatorPath } from "./paths.js";

type Options = {
  providers: readonly LLMProvider[];
  redis?: RedisCommands;
  analytics?: OperatorAnalytics;
  observability?: ObservabilityStore;
};

const teamOnly = windowSchema.pick({ teamId: true });
const empty = z.strictObject({});

const handle =
  (path: OperatorPath, options: Options): RequestHandler =>
  async (request, reply) => {
    const schema =
      path === "providers"
        ? empty
        : path === "budgets"
          ? teamOnly
          : windowSchema;
    const query = schema.safeParse(request.query);

    reply.set("cache-control", "no-store");

    const window = query.success ? resolveWindow(query.data) : null;

    if (!window) {
      reply.status(400).json({ error: { code: "invalid_operator_query" } });

      return;
    }

    try {
      switch (path) {
        case "providers":
          reply.json({
            source: "redis_circuit_state",
            items: await readProviderCircuits(options.providers, options.redis),
          });
          break;
        case "cache":
          if (!options.observability) throw new Error();

          reply.json({
            window,
            ...(await options.observability.summary(window)).cache,
          });
          break;
        case "budgets":
          if (!options.analytics) throw new Error();

          reply.json({
            period: "current_utc_month",
            items: await options.analytics.budgets(window.teamId),
          });
          break;
        case "team-spend":
        case "expensive-requests":
          if (!options.analytics) throw new Error();

          reply.json({
            window,
            source:
              path === "team-spend"
                ? "budget_settlements"
                : "persisted_budget_traces",
            items: await (path === "team-spend"
              ? options.analytics.topTeams(window)
              : options.analytics.expensive(window)),
          });
          break;
      }
    } catch {
      reply
        .status(503)
        .json({ error: { code: "operator_analytics_unavailable" } });
    }
  };

export const createOperatorRouter = (options: Options) => {
  const router = Router();

  for (const path of [
    "team-spend",
    "providers",
    "expensive-requests",
    "cache",
    "budgets",
  ] as const)
    router.get(`/${path}`, handle(path, options));

  return router;
};
