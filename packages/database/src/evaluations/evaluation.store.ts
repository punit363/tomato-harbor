import type { PrismaClient } from "../generated/prisma/client.js";
import { createEvaluationApiStore } from "./evaluation-api.store.js";
import { createEvaluationWorkStore } from "./evaluation-work.store.js";
import { createEvaluationResultsStore } from "./evaluation-results.store.js";

export const createEvaluationStore = (db: PrismaClient) => ({
  ...createEvaluationApiStore(db),
  ...createEvaluationWorkStore(db),
  ...createEvaluationResultsStore(db),
});

export type EvaluationStore = ReturnType<typeof createEvaluationStore>;
export type { EvaluationApiStore } from "./evaluation-api.store.js";
export type EvaluationClaim = NonNullable<
  Awaited<ReturnType<EvaluationStore["claim"]>>
>;
export type EvaluationWorkCase = NonNullable<
  Awaited<ReturnType<EvaluationStore["nextCase"]>>
>;
