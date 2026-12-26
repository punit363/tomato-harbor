import { z } from "zod";
import { evaluationPredictionSchema } from "./dataset.schemas.js";
import {
  evaluationResultSchema,
  evaluationTargetSchema,
} from "./run.schemas.js";

export const evaluationScoreFields = [
  "decision",
  "refundPaise",
  "reasonCode",
  "nextTool",
] as const;

export const evaluationScoreRowSchema = evaluationTargetSchema
  .extend({
    caseIndex: z.number().int().min(0).max(199),
    caseId: z.string().min(1).max(64),
    promptVersion: z.number().int().positive(),
    status: z.enum(["pending", "running", "succeeded", "failed", "uncertain"]),
    prediction: z.unknown(),
    usage: z.unknown(),
    durationMs: z.number().int().min(0).max(3_600_000).nullable(),
    costStatus: evaluationResultSchema.shape.costStatus,
    costNanorupees: evaluationResultSchema.shape.costNanorupees,
    pricingVersion: evaluationResultSchema.shape.pricingVersion,
    errorCode: evaluationResultSchema.shape.errorCode,
    requestId: evaluationResultSchema.shape.requestId,
  })
  .strip();

export const safeEvaluationPrediction = (value: unknown) => {
  const parsed = evaluationPredictionSchema.safeParse(value);

  return parsed.success ? parsed.data : null;
};

export type EvaluationScoreRow = z.infer<typeof evaluationScoreRowSchema>;
