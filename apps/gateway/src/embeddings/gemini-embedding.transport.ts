import { EmbeddingError } from "./embedding-error.js";

export type EmbeddingFetch = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

const endpoint =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:";
const responseLimit = 131072;

const discard = (response: Response) => {
  void response.body?.cancel().catch(() => undefined);
};

const readJson = async (
  response: Response,
  signal: AbortSignal,
): Promise<unknown> => {
  const reader = response.body?.getReader();

  if (!reader) throw new EmbeddingError("embedding_invalid_response");

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  let bytes = 0;
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };

  signal.addEventListener("abort", cancel, { once: true });

  try {
    for (;;) {
      signal.throwIfAborted();

      const result = await reader.read();

      signal.throwIfAborted();

      if (result.done) break;

      bytes += result.value.byteLength;

      if (bytes > responseLimit)
        throw new EmbeddingError("embedding_invalid_response");

      chunks.push(decoder.decode(result.value, { stream: true }));
    }

    chunks.push(decoder.decode());

    return JSON.parse(chunks.join(""));
  } catch (error) {
    if (signal.aborted) throw error;

    throw new EmbeddingError("embedding_invalid_response");
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
};

const retryDelay = (value: string | null) => {
  const seconds =
    value !== null && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
  const date = value ? Date.parse(value) - Date.now() : NaN;
  const duration = Number.isFinite(seconds)
    ? seconds * 1000
    : Number.isFinite(date)
      ? date
      : 60000;

  return Math.min(300000, Math.max(1000, duration));
};

export const createEmbeddingTransport =
  (key: string, send: EmbeddingFetch) =>
  async (
    operation: "countTokens" | "embedContent",
    body: unknown,
    signal: AbortSignal,
  ): Promise<unknown> => {
    signal.throwIfAborted();

    const response = await send(endpoint + operation, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
      redirect: "error",
      signal,
    });

    if (signal.aborted) {
      discard(response);
      signal.throwIfAborted();
    }

    if (!response.ok) {
      discard(response);

      if (response.status === 429)
        throw new EmbeddingError(
          "embedding_rate_limited",
          retryDelay(response.headers.get("retry-after")),
        );
      if (response.status === 401 || response.status === 403)
        throw new EmbeddingError("embedding_unauthorized");
      if (
        response.status === 400 ||
        response.status === 413 ||
        response.status === 422
      )
        throw new EmbeddingError("embedding_rejected");

      throw new EmbeddingError("embedding_unavailable");
    }

    return readJson(response, signal);
  };
