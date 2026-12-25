import { ProviderError } from "../providers/provider-error.js";
import type {
  CircuitOutcome,
  CircuitPermit,
  CircuitStore,
} from "./breaker.types.js";

export const beginCircuit = async (
  store: CircuitStore,
  key: string,
  signal?: AbortSignal,
  probeTimeoutMs = 30_000,
) => {
  signal?.throwIfAborted();

  let permit: CircuitPermit | undefined;

  try {
    permit = await store.acquire(key);
  } catch {
    throw new ProviderError("breaker_unavailable", true, 503);
  }

  if (!permit) throw new ProviderError("circuit_open", true, 503);

  const timeout = new AbortController();
  const timer = permit.probe
    ? setTimeout(() => timeout.abort(), probeTimeoutMs)
    : undefined;
  const executionSignal = signal
    ? AbortSignal.any([signal, timeout.signal])
    : timeout.signal;

  return {
    probe: !!permit.probe,
    signal: executionSignal,
    outcome: (error: unknown): CircuitOutcome =>
      signal?.aborted
        ? "neutral"
        : timeout.signal.aborted
          ? "failure"
          : error instanceof ProviderError && error.retryable
            ? "failure"
            : "neutral",
    error: (error: unknown) =>
      timeout.signal.aborted && !signal?.aborted
        ? new ProviderError("provider_timeout", true)
        : error,
    finish: async (outcome: CircuitOutcome) => {
      clearTimeout(timer);

      try {
        await store.settle(key, permit, outcome);
      } catch {
        // A store failure after execution must never replay a successful/billable request.
        console.error(JSON.stringify({ event: "circuit_settlement_failed" }));
      }
    },
  };
};
