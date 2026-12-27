import {
  observeEvaluationAccounting,
  type EvaluationAccounting,
} from "../evaluations/evaluation-accounting.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { ProviderError } from "../providers/provider-error.js";
import { BudgetExecutionError } from "../budgets/execution/budget-execution-error.js";
import type { RoutingTraceFields } from "../routing/response-attribution.js";
import type { TraceEvent, TraceSink } from "./trace.events.js";

export interface TraceContext {
  evaluationAccounting?: EvaluationAccounting;
  cache?: Pick<
    TraceEvent,
    | "cacheExact"
    | "cacheSemantic"
    | "cacheLookupMs"
    | "cacheEmbeddingAttempts"
    | "cacheEstimateMethod"
    | "cacheGrossOutputNanorupees"
    | "cacheEstimatePricingVersion"
  >;
  sink: TraceSink;
  requestId: string;
  sessionId?: string;
  identity: () => { teamId: string; keyId: string } | null;
  sequence: { value: number };
  attemptId?: string;
  attemptPurpose?: "schema_repair";
  repair?: Pick<
    TraceEvent,
    "schemaRepairVersion" | "schemaRepairStatus" | "schemaRepairDurationMs"
  >;
  routing?: () => RoutingTraceFields;
  experiment?: Pick<
    TraceEvent,
    "experimentId" | "experimentVariant" | "assignedProvider"
  >;
  schema?: Pick<TraceEvent, "schemaValidatorVersion" | "schemaValidation">;
  topics?: Pick<
    TraceEvent,
    "topicsVersion" | "topicsRevision" | "topicsStatus"
  >;
  pii?: Pick<TraceEvent, "piiVersion" | "redactions" | "piiStatus">;
}

export const traceContext = new AsyncLocalStorage<TraceContext>();

export const emitTrace = (
  fields: Omit<
    TraceEvent,
    "schemaVersion" | "eventId" | "requestId" | "occurredAt" | "sessionId"
  >,
) => {
  const context = traceContext.getStore();

  if (!context) return;

  try {
    if (context.evaluationAccounting)
      observeEvaluationAccounting(context.evaluationAccounting, fields);

    const identity = context.identity();
    const routing = context.routing?.();
    const intent = routing
      ? {
          requestedModelHash: routing.requestedModelHash,
          preferredProvider: routing.preferredProvider,
          preferredModelHash: routing.preferredModelHash,
          routingStrategy: routing.routingStrategy,
          routingRevision: routing.routingRevision,
          routingBasis: routing.routingBasis,
          routeHash: routing.routeHash,
        }
      : {};

    context.sink.emit({
      schemaVersion: 1,
      eventId: randomUUID(),
      requestId: context.requestId,
      occurredAt: new Date().toISOString(),
      ...(identity ? { teamId: identity.teamId, keyId: identity.keyId } : {}),
      ...(identity && context.sessionId
        ? { sessionId: context.sessionId }
        : {}),
      ...(context.attemptId ? { attemptId: context.attemptId } : {}),
      ...(context.attemptPurpose
        ? { attemptPurpose: context.attemptPurpose }
        : {}),
      ...intent,
      ...(fields.kind === "request"
        ? {
            ...routing,
            ...context.experiment,
            ...context.pii,
            ...context.topics,
            ...context.schema,
            ...context.repair,
            ...context.cache,
          }
        : {}),
      ...fields,
    });
  } catch {
    // Observability can never change inference or accounting outcomes.
  }
};

export const traceFailure = (error: unknown): TraceEvent["errorCode"] => {
  if (error instanceof BudgetExecutionError) return error.code;
  if (
    error instanceof ProviderError &&
    !["circuit_open", "breaker_unavailable"].includes(error.code)
  )
    return error.code as TraceEvent["errorCode"];

  return "internal_error";
};
