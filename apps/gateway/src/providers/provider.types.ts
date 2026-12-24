import type {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionCreateParamsBase,
} from "openai/resources/chat/completions";

// Reuse the approved OpenAI-compatible wire types; providers own model selection.
export type ChatRequest = Omit<
  ChatCompletionCreateParamsBase,
  "model" | "stream" | "stream_options"
>;

export type ProviderName = "openai" | "gemini";

export interface ProviderOptions {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  // Tests replace transport, while still exercising the real SDK.
  fetch?: typeof globalThis.fetch;
}

export interface LLMProvider {
  readonly name: ProviderName;
  readonly model: string;
  complete: (
    request: ChatRequest,
    signal?: AbortSignal,
  ) => Promise<ChatCompletion>;
  stream: (
    request: ChatRequest,
    signal?: AbortSignal,
  ) => AsyncIterable<ChatCompletionChunk>;
}
