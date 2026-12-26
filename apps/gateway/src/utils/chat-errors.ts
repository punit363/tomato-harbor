import { SchemaValidationError } from "../guardrails/schema/schema-error.js";
import { TopicGuardError } from "../guardrails/topics/topic-error.js";
import { PiiRedactionError } from "../guardrails/pii/pii.types.js";
import type { ApiErrorResponse } from "@tomato/contracts";
import { BudgetExecutionError } from "../budgets/execution/budget-execution-error.js";
import { ProviderError } from "../providers/provider-error.js";

export const chatError = (
  error: unknown,
): {
  status: number;
  body: ApiErrorResponse;
  retryAfter?: string;
} => {
  if (error instanceof SchemaValidationError) {
    return {
      status: error.status,
      body: {
        error: {
          message: "Structured output could not be validated.",
          type: error.status === 400 ? "invalid_request_error" : "server_error",
          code: error.code,
          param: null,
        },
      },
    };
  }

  if (error instanceof TopicGuardError) {
    return {
      status: error.status,
      body: {
        error: {
          message:
            error.code === "topic_blocked"
              ? "Request is blocked by the team's topic policy."
              : "Topic policy could not evaluate this request.",
          type: error.status >= 500 ? "server_error" : "invalid_request_error",
          code: error.code,
          param: null,
        },
      },
    };
  }

  if (error instanceof PiiRedactionError) {
    return {
      status: error.status,
      body: {
        error: {
          message: "Request cannot be safely redacted.",
          type: error.status === 400 ? "invalid_request_error" : "server_error",
          code: error.code,
          param: null,
        },
      },
    };
  }

  if (error instanceof BudgetExecutionError) {
    return {
      status: error.status,
      body: {
        error: {
          message:
            error.status === 429
              ? "Team budget cannot admit this provider attempt."
              : error.status === 400
                ? "Request is outside the supported budget billing profile or output cap."
                : "Budget admission is not available for this model.",
          type:
            error.status === 429
              ? "rate_limit_error"
              : error.status === 400
                ? "invalid_request_error"
                : "server_error",
          code: error.code,
          param: null,
        },
      },
    };
  }

  const provider = error instanceof ProviderError ? error : undefined;
  const status =
    provider?.code === "provider_timeout"
      ? 504
      : provider?.status === 429
        ? 429
        : provider?.status === 400 || provider?.status === 422
          ? 400
          : provider?.code === "provider_unavailable" ||
              provider?.code === "circuit_open" ||
              provider?.code === "breaker_unavailable"
            ? 503
            : 502;
  const code = provider?.code ?? "provider_error";
  const retryAfter = provider?.retryAfterMs;

  return {
    status,
    body: {
      error: {
        message: "The model provider could not complete the request.",
        type:
          status === 429
            ? "rate_limit_error"
            : status === 400
              ? "invalid_request_error"
              : "server_error",
        code,
        param: null,
      },
    },
    retryAfter:
      retryAfter !== undefined && Number.isFinite(retryAfter) && retryAfter >= 0
        ? String(Math.ceil(retryAfter / 1000))
        : undefined,
  };
};
