import OpenAI from "openai";

export type ProviderErrorCode =
  | "provider_cancelled"
  | "provider_timeout"
  | "provider_rate_limited"
  | "provider_unavailable"
  | "provider_rejected_request"
  | "provider_error"
  | "circuit_open"
  | "breaker_unavailable";

export class ProviderError extends Error {
  constructor(
    readonly code: ProviderErrorCode,
    readonly retryable: boolean,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    // Never retain the original SDK error: it may contain request/response data.
    super(`Provider request failed (${code}).`);
    this.name = "ProviderError";
  }
}

const readRetryAfter = (headers: Headers | undefined): number | undefined => {
  const value = headers?.get("retry-after");

  if (!value) {
    return undefined;
  }

  const seconds = Number(value);
  const delay = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(value) - Date.now();

  return Number.isFinite(delay) && delay >= 0 ? delay : undefined;
};

export const normalizeProviderError = (
  error: unknown,
  signal?: AbortSignal,
): ProviderError => {
  if (signal?.aborted || error instanceof OpenAI.APIUserAbortError) {
    return new ProviderError("provider_cancelled", false);
  }

  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return new ProviderError("provider_timeout", true);
  }

  if (error instanceof OpenAI.APIConnectionError) {
    return new ProviderError("provider_unavailable", true);
  }

  if (error instanceof OpenAI.APIError) {
    const status = error.status;
    const retryable =
      status === 408 ||
      status === 429 ||
      (status !== undefined && status >= 500);
    const code =
      status === 429
        ? "provider_rate_limited"
        : retryable
          ? "provider_unavailable"
          : status !== undefined && status >= 400 && status < 500
            ? "provider_rejected_request"
            : "provider_error";

    return new ProviderError(
      code,
      retryable,
      status,
      readRetryAfter(error.headers),
    );
  }

  return new ProviderError("provider_error", false);
};
