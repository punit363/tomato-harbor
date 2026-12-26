import { createGeminiEmbeddings } from "../src/embeddings/gemini-embedding.service.js";
import type { EmbeddingFetch } from "../src/embeddings/gemini-embedding.transport.js";
import { EmbeddingError } from "../src/embeddings/embedding-error.js";

export const embeddingKey = "synthetic-server-only-embedding-key";
export const values = () =>
  Array.from({ length: 768 }, (_, index) => (index % 2 ? -2 : 1));
export const embeddingCode = (code: string) => (error: unknown) =>
  error instanceof EmbeddingError && error.code === code;
export const fixture = (
  reply?: (
    operation: "countTokens" | "embedContent",
    init: RequestInit,
  ) => Promise<Response>,
  options: Partial<Parameters<typeof createGeminiEmbeddings>[0]> = {},
) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const send: EmbeddingFetch = async (url, init) => {
    calls.push({ url, init });

    return reply
      ? reply(
          url.endsWith(":countTokens") ? "countTokens" : "embedContent",
          init,
        )
      : Response.json(
          url.endsWith(":countTokens")
            ? { totalTokens: 7 }
            : { embedding: { values: values() } },
        );
  };
  const service = createGeminiEmbeddings({
    apiKey: embeddingKey,
    fetch: send,
    ...options,
  });

  return { service, calls };
};
