import type { BudgetExecution } from "../budgets/execution/budget-attempt.js";
import { providerWithBudget } from "../budgets/execution/budget.provider.js";
import { providerWithCircuit } from "../breaker/circuit.provider.js";
import type { CircuitStore } from "../breaker/breaker.types.js";
import type {
  LLMProvider,
  RoutingObserver,
} from "../providers/provider.types.js";
import { SchemaValidationError } from "../guardrails/schema/schema-error.js";
import { providerWithTrace } from "../tracing/trace.provider.js";
import {
  attemptTimeouts,
  establishmentTimeouts,
  providerWithTimeouts,
} from "../timeouts/timeout.provider.js";
import { providerWithFallback } from "./fallback.service.js";

export const createChatExecution = (
  candidates: readonly LLMProvider[],
  model: string,
  observer: RoutingObserver,
  circuits: CircuitStore,
  budget: BudgetExecution,
) => {
  let selected: LLMProvider | undefined;

  const wrap = (candidate: LLMProvider, repair = false) =>
    providerWithCircuit(
      providerWithTrace(
        providerWithBudget(
          providerWithTimeouts(candidate, attemptTimeouts),
          budget,
        ),
        repair ? "schema_repair" : undefined,
      ),
      circuits,
      { retry: !repair },
    );

  const provider = providerWithFallback(
    candidates.map((candidate) => wrap(candidate)),
    model,
    {
      attempt: observer.attempt,
      response: (identity, responseModel) => {
        selected = candidates.find(
          (candidate) =>
            candidate.name === identity.name &&
            candidate.model === identity.model,
        );
        observer.response(identity, responseModel);
      },
    },
  );

  const repairProvider = () => {
    if (!selected)
      throw new SchemaValidationError("schema_validation_unavailable", 503);

    return providerWithTimeouts(wrap(selected, true), establishmentTimeouts);
  };

  const repair: Pick<LLMProvider, "complete" | "stream"> = {
    complete: async (request, signal) => {
      const candidate = selected;
      const result = await repairProvider().complete(request, signal);

      if (candidate) observer.response(candidate, result.model);

      return result;
    },
    // Generator syntax keeps repair transport cancellation and streaming cleanup intact.
    stream: async function* (request, signal) {
      const candidate = selected;
      let observed = false;

      for await (const chunk of repairProvider().stream(request, signal)) {
        if (!observed && candidate) observer.response(candidate, chunk.model);

        observed = true;

        yield chunk;
      }
    },
  };

  return {
    provider: provider
      ? providerWithTimeouts(provider, establishmentTimeouts)
      : undefined,
    repair,
  };
};
