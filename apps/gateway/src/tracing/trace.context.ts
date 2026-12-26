import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { ProviderError } from "../providers/provider-error.js";
import { BudgetExecutionError } from "../budgets/execution/budget-execution-error.js";
import type { TraceEvent, TraceSink } from "./trace.events.js";

interface TraceContext {
  sink: TraceSink;
  requestId: string;
  identity: () => { teamId: string; keyId: string } | null;
  sequence: { value: number };
  attemptId?: string;
}

export const traceContext = new AsyncLocalStorage<TraceContext>();

export const emitTrace = (
  fields: Omit<
    TraceEvent,
    "schemaVersion" | "eventId" | "requestId" | "occurredAt"
  >,
) => {
  const context = traceContext.getStore();

  if (!context) return;

  try {
    const identity = context.identity();

    context.sink.emit({
      schemaVersion: 1,
      eventId: randomUUID(),
      requestId: context.requestId,
      occurredAt: new Date().toISOString(),
      ...(identity ? { teamId: identity.teamId, keyId: identity.keyId } : {}),
      ...(context.attemptId ? { attemptId: context.attemptId } : {}),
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
