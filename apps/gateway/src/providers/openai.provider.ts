import OpenAI from "openai";
import type { Stream } from "openai/core/streaming";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";
import type { GatewayConfig } from "../config.js";
import { normalizeProviderError } from "./provider-error.js";
import type { LLMProvider } from "./provider.types.js";

interface OpenAIProviderOptions {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  // Dependency injection replaces transport in component tests, not the SDK.
  fetch?: typeof globalThis.fetch;
}

export const createOpenAIProvider = (
  options: OpenAIProviderOptions,
): LLMProvider => {
  if (!options.apiKey.trim() || !options.model.trim()) {
    throw new Error("OpenAI API key and model must be configured.");
  }

  const client = new OpenAI({
    apiKey: options.apiKey,
    baseURL: "https://api.openai.com/v1",
    maxRetries: 0,
    timeout: options.timeoutMs ?? 10_000,
    fetch: options.fetch,
    logLevel: "off",
  });

  return {
    name: "openai",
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

export const createConfiguredOpenAIProvider = (
  config: Pick<GatewayConfig, "OPENAI_API_KEY" | "OPENAI_MODEL">,
): LLMProvider | undefined => {
  if (!config.OPENAI_API_KEY || !config.OPENAI_MODEL) {
    return undefined;
  }

  return createOpenAIProvider({
    apiKey: config.OPENAI_API_KEY,
    model: config.OPENAI_MODEL,
  });
};
