import { z } from "zod";
import { promptNameSchema, promptVersionSchema } from "../prompt-templates.js";
import { evaluationPredictionSchema } from "./dataset.schemas.js";

export const evaluationTargetSchema = z.strictObject({
  provider: z.enum(["openai", "gemini"]),
  model: z.string().min(1).max(256),
});

export const evaluationRunInputSchema = z
  .strictObject({
    idempotencyKey: z.uuid(),
    datasetId: z.literal("refund-resolution"),
    datasetVersion: z.literal(1),
    promptName: promptNameSchema,
    promptVersions: z.array(promptVersionSchema).min(1).max(2),
    targets: z.array(evaluationTargetSchema).min(1).max(2),
    maxOutputTokens: z.number().int().min(1).max(1024).default(512),
  })
  .refine(
    (value) =>
      new Set(value.promptVersions).size === value.promptVersions.length &&
      new Set(value.targets.map((target) => JSON.stringify(target))).size ===
        value.targets.length,
    "Duplicate evaluation selections",
  );

export const evaluationDefinitionSchema = z
  .strictObject({
    request: evaluationRunInputSchema,
    datasetFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    prompts: z
      .array(
        z.strictObject({
          version: promptVersionSchema,
          template: z.string().min(1).max(16384),
        }),
      )
      .min(1)
      .max(2),
  })
  .refine(
    (value) =>
      value.prompts.length === value.request.promptVersions.length &&
      value.prompts.every(
        (prompt, index) =>
          prompt.version === value.request.promptVersions[index],
      ),
    "Prompt snapshot mismatch",
  );

const usage = z
  .strictObject({
    prompt_tokens: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    completion_tokens: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    total_tokens: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  })
  .refine(
    (value) =>
      Number.isSafeInteger(value.prompt_tokens + value.completion_tokens) &&
      value.total_tokens === value.prompt_tokens + value.completion_tokens,
  );

export const evaluationErrorCodes = [
  "gateway_rejected",
  "invalid_response",
  "network_unknown",
  "interrupted_unknown",
  "configuration_mismatch",
  "dataset_mismatch",
  "run_deadline",
  "team_unavailable",
] as const;

export const evaluationResultSchema = z
  .strictObject({
    status: z.enum(["succeeded", "failed", "uncertain"]),
    prediction: evaluationPredictionSchema.nullable(),
    usage: usage.nullable(),
    requestId: z.uuid().nullable(),
    durationMs: z.number().int().min(0).max(3_600_000),
    costStatus: z.enum(["confirmed", "uncertain", "unknown"]),
    costNanorupees: z
      .string()
      .regex(/^(0|[1-9][0-9]{0,18})$/)
      .refine((value) => BigInt(value) <= 9223372036854775807n)
      .nullable(),
    pricingVersion: z.string().min(1).max(128).nullable(),
    errorCode: z.enum(evaluationErrorCodes).nullable(),
  })
  .refine(
    (value) =>
      (value.status === "succeeded"
        ? value.prediction !== null && value.errorCode === null
        : value.prediction === null && value.errorCode !== null) &&
      (value.costStatus === "confirmed"
        ? value.costNanorupees !== null
        : value.costNanorupees === null),
    "Inconsistent evaluation result",
  );

export type EvaluationRunInput = z.infer<typeof evaluationRunInputSchema>;
export type EvaluationDefinition = z.infer<typeof evaluationDefinitionSchema>;
export type EvaluationResult = z.infer<typeof evaluationResultSchema>;
export type EvaluationTarget = z.infer<typeof evaluationTargetSchema>;
