import { Router, type RequestHandler } from "express";
import type { ExperimentReports } from "@tomato/database";
import { z } from "zod";
import type { ExperimentSettings } from "./settings.js";
import {
  resolveWindow,
  windowSchema,
} from "../observability/observability.schemas.js";

const scope = z.strictObject({
  ...windowSchema.shape,
  teamId: z.uuid().transform((value) => value.toLowerCase()),
  experimentId: z.uuid().transform((value) => value.toLowerCase()),
});

const report =
  (mode: "ab" | "shadow", reports?: ExperimentReports): RequestHandler =>
  async (request, reply) => {
    const filters = scope.safeParse(request.query);
    const window = filters.success ? resolveWindow(filters.data) : null;

    reply.set("cache-control", "no-store");

    if (!filters.success || !window) {
      reply.status(400).json({ error: { code: "invalid_experiment_query" } });

      return;
    }

    const input = {
      ...window,
      teamId: filters.data.teamId,
      experimentId: filters.data.experimentId,
    };

    try {
      if (!reports) throw new Error("Experiment reporting unavailable");

      const result =
        mode === "shadow"
          ? await reports.shadow(input, 50)
          : {
              items: (await reports.ab(input)).map((variant) => ({
                ...variant,
                successRate:
                  Number(variant.successes) / Number(variant.requests),
                fallbackRate:
                  Number(variant.fallbacks) / Number(variant.requests),
              })),
              coverage: "persisted_terminal_traces",
              refundResolutionRate: null,
            };

      reply.json({ window, ...result });
    } catch {
      reply
        .status(503)
        .json({ error: { code: "experiment_report_unavailable" } });
    }
  };

export const createExperimentRouter = (
  settings: ExperimentSettings,
  reports?: ExperimentReports,
) => {
  const router = Router();

  router.get("/", (request, reply) => {
    const filters = scope.pick({ teamId: true }).safeParse(request.query);

    reply.set("cache-control", "no-store");

    if (!filters.success) {
      reply.status(400).json({ error: { code: "invalid_experiment_query" } });

      return;
    }

    const team = filters.data.teamId;
    const ab = settings.ab.find((entry) => entry.teamId === team);
    const shadow =
      settings.shadow?.teamId === team ? settings.shadow : undefined;

    reply.json({
      ab: ab
        ? { id: ab.id, a: ab.a, b: ab.b, variantBPercent: ab.variantBPercent }
        : null,
      shadow: shadow
        ? {
            id: shadow.id,
            provider: shadow.provider,
            model: shadow.model,
            samplePercent: shadow.samplePercent,
          }
        : null,
    });
  });
  router.get("/ab", report("ab", reports));
  router.get("/shadow", report("shadow", reports));

  return router;
};
