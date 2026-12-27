import { createHash } from "node:crypto";
import type { Request } from "express";
import { traceSessionIdSchema } from "@tomato/contracts/trace-events";
import type { LLMProvider } from "../providers/provider.types.js";
import type { ExperimentSettings } from "./settings.js";

export const experimentBucket = (...ids: string[]) =>
  (createHash("sha256").update(ids.join(":")).digest().readUInt32BE() /
    2 ** 32) *
  100;

export const canExperiment = (request: Request) =>
  !!request.identity &&
  !request.identity.contest &&
  ["x-tomato-chaos", "x-tomato-eval", "x-tomato-shadow"].every(
    (header) => request.get(header) === undefined,
  );

export const assignExperiment = (
  request: Request,
  model: string,
  candidates: readonly LLMProvider[],
  experiments: ExperimentSettings["ab"],
) => {
  if (model !== "auto" || !canExperiment(request)) return;

  const experiment = experiments.find(
    (item) => item.teamId === request.identity!.teamId,
  );
  const sessionId = traceSessionIdSchema.safeParse(
    request.get("x-tomato-session-id"),
  );

  if (!experiment || !sessionId.success) return;

  const first = candidates.find((candidate) => candidate.name === experiment.a);
  const second = candidates.find(
    (candidate) => candidate.name === experiment.b,
  );

  if (!first || !second) return;

  const variant =
    experimentBucket(experiment.id, request.identity!.teamId, sessionId.data) <
    experiment.variantBPercent
      ? "b"
      : "a";
  const assigned = variant === "a" ? first : second;

  return {
    providers: [
      assigned,
      ...candidates.filter((candidate) => candidate !== assigned),
    ],
    experiment: {
      experimentId: experiment.id,
      experimentVariant: variant,
      assignedProvider: assigned.name,
    },
  } as const;
};
