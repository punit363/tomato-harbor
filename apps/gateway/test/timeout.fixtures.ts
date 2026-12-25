import { setTimeout as sleep } from "node:timers/promises";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";
import { ProviderError } from "../src/providers/provider-error.js";

export { sleep };

export const never = <T>(): Promise<T> => new Promise(() => undefined);

export const isTimeout = (error: unknown) =>
  error instanceof ProviderError &&
  error.code === "provider_timeout" &&
  error.retryable;

export const isCancellation = (error: unknown) =>
  error instanceof ProviderError && error.code === "provider_cancelled";

export const collect = async (source: AsyncIterable<ChatCompletionChunk>) => {
  const chunks: ChatCompletionChunk[] = [];

  for await (const chunk of source) {
    chunks.push(chunk);
  }

  return chunks;
};
