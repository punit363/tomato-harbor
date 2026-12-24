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

export interface LLMProvider {
  readonly name: string;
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
