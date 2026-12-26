import type { LLMProvider } from "../providers/provider.types.js";
import { ProviderError } from "../providers/provider-error.js";
import { providerWithRetry } from "../services/retry.service.js";
import type { CircuitOutcome, CircuitStore } from "./breaker.types.js";
import { circuitKey } from "./redis-circuit.store.js";
import { beginCircuit } from "./circuit-execution.js";

export const providerWithCircuit = (
  provider: LLMProvider,
  store: CircuitStore,
  options: { retry?: boolean } = {},
): LLMProvider => {
  const key = circuitKey(provider);
  const normal =
    options.retry === false ? provider : providerWithRetry(provider);

  return {
    name: provider.name,
    model: provider.model,
    complete: async (request, signal) => {
      const execution = await beginCircuit(store, key, signal);
      let outcome: CircuitOutcome = "neutral";

      try {
        execution.signal.throwIfAborted();

        const result = await (execution.probe ? provider : normal).complete(
          request,
          execution.signal,
        );

        execution.signal.throwIfAborted();
        outcome = "success";
        return result;
      } catch (error) {
        outcome = execution.outcome(error);
        throw execution.error(error);
      } finally {
        await execution.finish(outcome);
      }
    },
    // Generators preserve streamed output and close the underlying iterator on exit.
    stream: async function* (request, signal) {
      const execution = await beginCircuit(store, key, signal);
      let outcome: CircuitOutcome = "neutral";
      let emitted = false;

      try {
        execution.signal.throwIfAborted();

        for await (const chunk of (execution.probe ? provider : normal).stream(
          request,
          execution.signal,
        )) {
          execution.signal.throwIfAborted();
          emitted = true;
          yield chunk;
        }

        execution.signal.throwIfAborted();

        if (!emitted) throw new ProviderError("provider_unavailable", true);

        outcome = "success";
      } catch (error) {
        outcome = execution.outcome(error);
        throw execution.error(error);
      } finally {
        await execution.finish(outcome);
      }
    },
  };
};
