import type { LLMProvider } from "../providers/provider.types.js";
import { ProviderError } from "../providers/provider-error.js";
import { retryDelay, waitForRetry } from "./retry-delay.js";

interface RetryDependencies {
  wait?: (delayMs: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
}

export const providerWithRetry = (
  provider: LLMProvider,
  dependencies: RetryDependencies = {},
): LLMProvider => {
  const wait = dependencies.wait ?? waitForRetry;
  const random = dependencies.random ?? Math.random;

  return {
    name: provider.name,
    model: provider.model,
    complete: async (request, signal) => {
      for (let attempt = 0; ; attempt += 1) {
        signal?.throwIfAborted();

        try {
          return await provider.complete(request, signal);
        } catch (error) {
          const delay = retryDelay(error, attempt, random);

          if (signal?.aborted || delay === undefined) {
            throw error;
          }

          await wait(delay, signal);
        }
      }
    },
    // Incremental output requires a generator; arrows cannot yield.
    stream: async function* (request, signal) {
      for (let attempt = 0; ; attempt += 1) {
        let emitted = false;

        signal?.throwIfAborted();

        try {
          for await (const chunk of provider.stream(request, signal)) {
            signal?.throwIfAborted();
            emitted = true;
            yield chunk;
          }

          if (!emitted) {
            throw new ProviderError("provider_unavailable", true);
          }

          return;
        } catch (error) {
          const delay = emitted
            ? undefined
            : retryDelay(error, attempt, random);

          if (signal?.aborted || delay === undefined) {
            throw error;
          }

          await wait(delay, signal);
        }
      }
    },
  };
};
