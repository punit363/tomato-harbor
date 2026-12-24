import OpenAI from "openai";
import type { Stream } from "openai/core/streaming";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";
import { normalizeProviderError } from "./provider-error.js";
import type {
  LLMProvider,
  ProviderName,
  ProviderOptions,
} from "./provider.types.js";

// Provider selection never accepts a caller-supplied URL or SDK environment override.
const providerEndpoints: Record<ProviderName, string> = {
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/",
};

export const createCompatibleProvider = (
  name: ProviderName,
  options: ProviderOptions,
): LLMProvider => {
  if (!options.apiKey.trim() || !options.model.trim()) {
    throw new Error("Provider API key and model must be configured.");
  }

  const client = new OpenAI({
    apiKey: options.apiKey,
    baseURL: providerEndpoints[name],
    maxRetries: 0,
    timeout: options.timeoutMs ?? 10_000,
    fetch: options.fetch,
    logLevel: "off",
  });

  return {
    name,
    model: options.model,
    complete: async (request, signal) => {
      try {
        signal?.throwIfAborted();

        return await client.chat.completions.create(
          { ...request, model: options.model, stream: false },
          { signal },
        );
      } catch (error) {
        throw normalizeProviderError(error, signal);
      }
    },
    // Async generator syntax is required to yield chunks with lazy consumption.
    stream: async function* (request, signal) {
      let stream: Stream<ChatCompletionChunk> | undefined;

      try {
        signal?.throwIfAborted();

        const response = await client.chat.completions.create(
          {
            ...request,
            model: options.model,
            stream: true,
            stream_options: { include_usage: true },
          },
          { signal },
        );

        stream = response;

        for await (const chunk of response) {
          yield chunk;
        }

        signal?.throwIfAborted();
      } catch (error) {
        throw normalizeProviderError(error, signal);
      } finally {
        // Also cancel upstream when a consumer stops before [DONE].
        stream?.controller.abort();
      }
    },
  };
};
