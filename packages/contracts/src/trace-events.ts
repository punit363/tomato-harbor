import { z } from "zod";

export const traceSessionIdSchema = z
  .uuidv4()
  .transform((value) => value.toLowerCase());

const traceEventFields = z.strictObject({
  cacheExact: z.enum(["hit", "miss", "bypass", "unavailable"]).optional(),
  cacheSemantic: z.enum(["hit", "miss", "bypass", "unavailable"]).optional(),
  cacheLookupMs: z.number().finite().min(0).max(300000).optional(),
  cacheEmbeddingAttempts: z.number().int().min(0).max(1).optional(),
  cacheEstimateMethod: z.literal("utf8_output_div4_v1").optional(),
  cacheGrossOutputNanorupees: z
    .string()
    .regex(/^\d{1,30}$/)
    .optional(),
  cacheEstimatePricingVersion: z
    .string()
    .regex(/^pricing-v1-[a-f0-9]{64}$/)
    .optional(),
  schemaVersion: z.literal(1),
  eventId: z.uuid(),
  requestId: z.uuid(),
  sessionId: traceSessionIdSchema.optional(),
  occurredAt: z.iso.datetime(),
  kind: z.enum(["request", "attempt", "budget"]),
  teamId: z.uuid().optional(),
  keyId: z.uuid().optional(),
  attemptId: z.uuid().optional(),
  reservationId: z.uuid().optional(),
  provider: z.enum(["openai", "gemini"]).optional(),
  responseModelHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  requestedModelHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  preferredProvider: z.enum(["openai", "gemini"]).optional(),
  preferredModelHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  fallback: z.boolean().optional(),
  fallbackAttempted: z.boolean().optional(),
  routingStrategy: z
    .enum(["priority", "cheapest", "fastest", "quality"])
    .optional(),
  routingRevision: z.number().int().nonnegative().max(2147483647).optional(),
  routingBasis: z
    .enum([
      "explicit_model",
      "configured_priority",
      "price_quote",
      "observed_latency",
      "operator_quality",
      "insufficient_observations",
    ])
    .optional(),
  routeHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  experimentId: z.uuid().optional(),
  experimentVariant: z.enum(["a", "b"]).optional(),
  assignedProvider: z.enum(["openai", "gemini"]).optional(),
  routeAttempts: z.number().int().nonnegative().safe().optional(),
  modelHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  ordinal: z.number().int().positive().optional(),
  status: z
    .enum([
      "success",
      "error",
      "cancelled",
      "settled",
      "uncertain",
      "released",
      "release_failed",
    ])
    .optional(),
  errorCode: z
    .enum([
      "provider_timeout",
      "provider_rate_limited",
      "provider_unavailable",
      "provider_rejected_request",
      "provider_cancelled",
      "provider_error",
      "budget_exhausted",
      "budget_unavailable",
      "budget_model_not_configured",
      "budget_request_unsupported",
      "internal_error",
    ])
    .optional(),
  attemptPurpose: z.literal("schema_repair").optional(),
  schemaRepairVersion: z.literal("single-v1").optional(),
  schemaRepairStatus: z
    .enum([
      "admission",
      "attempting",
      "succeeded",
      "failed",
      "blocked",
      "cancelled",
    ])
    .optional(),
  schemaRepairDurationMs: z
    .number()
    .finite()
    .nonnegative()
    .max(300000)
    .optional(),
  schemaValidatorVersion: z.literal("ajv8-draft7-v1").optional(),
  schemaValidation: z
    .enum([
      "pending",
      "ready",
      "valid",
      "invalid_schema",
      "invalid_output",
      "limit",
      "unavailable",
    ])
    .optional(),
  topicsVersion: z.literal("literal-v1").optional(),
  topicsRevision: z.number().int().min(0).max(2147483647).optional(),
  topicsStatus: z
    .enum(["pending", "allowed", "blocked", "rejected", "unavailable"])
    .optional(),
  piiStatus: z.enum(["clean", "redacted", "rejected"]).optional(),
  piiVersion: z.literal("patterns-v1").optional(),
  redactions: z
    .strictObject({
      email: z.number().int().min(0).max(1000000),
      phone: z.number().int().min(0).max(1000000),
      aadhaar: z.number().int().min(0).max(1000000),
      pan: z.number().int().min(0).max(1000000),
    })
    .optional(),
  httpStatus: z.number().int().min(100).max(599).optional(),
  durationMs: z.number().finite().nonnegative().optional(),
  firstChunkMs: z.number().finite().nonnegative().optional(),
  inputTokens: z.number().int().nonnegative().safe().optional(),
  cachedInputTokens: z.number().int().nonnegative().safe().optional(),
  outputTokens: z.number().int().nonnegative().safe().optional(),
  totalNanorupees: z
    .string()
    .regex(/^\d{1,30}$/)
    .optional(),
  pricingVersion: z
    .string()
    .regex(/^pricing-v1-[a-f0-9]{64}$/)
    .optional(),
});

export const traceEventSchema = traceEventFields
  .refine(
    (event) => event.sessionId === undefined || event.teamId !== undefined,
  )
  .refine((event) => {
    const fields = [
      event.experimentId,
      event.experimentVariant,
      event.assignedProvider,
    ];

    return (
      fields.every((value) => value === undefined) ||
      (event.kind === "request" &&
        !!event.teamId &&
        !!event.sessionId &&
        fields.every(Boolean))
    );
  });

export type TraceEvent = z.infer<typeof traceEventSchema>;

export interface TraceSink {
  emit: (event: TraceEvent) => void;
}

export const silentTraceSink: TraceSink = { emit: () => undefined };
