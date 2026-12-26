import type {
  LLMProvider,
  RoutingObserver,
} from "../providers/provider.types.js";
import { ProviderError } from "../providers/provider-error.js";
import { selectProvider } from "./chat.service.js";

const canFailOver = (error: unknown, signal?: AbortSignal): boolean =>
  !signal?.aborted && error instanceof ProviderError && error.retryable;

export const providerWithFallback = (
  providers: readonly LLMProvider[],
  model: string,
  observer?: RoutingObserver,
): LLMProvider | undefined => {
  const preferred = selectProvider(providers, model);

  if (!preferred) {
    return undefined;
  }

  // At most one attempt per provider, even if multiple models are registered.
  const seen = new Set([preferred.name]);
  const candidates = [preferred];

  for (const provider of providers) {
    if (!seen.has(provider.name)) {
      candidates.push(provider);
      seen.add(provider.name);
    }
  }

  return {
    name: preferred.name,
    model: preferred.model,
    complete: async (request, signal) => {
      for (const [index, provider] of candidates.entries()) {
        signal?.throwIfAborted();
        observer?.attempt(provider);

        try {
          const result = await provider.complete(request, signal);

          observer?.response(provider, result.model);

          return result;
        } catch (error) {
          if (!canFailOver(error, signal) || index === candidates.length - 1) {
            throw error;
          }
        }
      }

      throw new ProviderError("provider_unavailable", true);
    },
    // Generator syntax is required to preserve incremental chunks and cleanup.
    stream: async function* (request, signal) {
      for (const [index, provider] of candidates.entries()) {
        let emitted = false;

        signal?.throwIfAborted();
        observer?.attempt(provider);

        try {
          for await (const chunk of provider.stream(request, signal)) {
            if (!emitted) observer?.response(provider, chunk.model);

            emitted = true;
            yield chunk;
          }

          if (!emitted) {
            throw new ProviderError("provider_unavailable", true);
          }

          return;
        } catch (error) {
          // Even an internal usage-only chunk commits this attempt. Never splice streams.
          if (
            emitted ||
            !canFailOver(error, signal) ||
            index === candidates.length - 1
          ) {
            throw error;
          }
        }
      }
    },
  };
};
