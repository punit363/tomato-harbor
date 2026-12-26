export class EmbeddingError extends Error {
  constructor(
    public readonly code:
      | "embedding_not_configured"
      | "embedding_input_invalid"
      | "embedding_input_ineligible"
      | "embedding_input_too_long"
      | "embedding_busy"
      | "embedding_rate_limited"
      | "embedding_cancelled"
      | "embedding_timeout"
      | "embedding_unauthorized"
      | "embedding_rejected"
      | "embedding_unavailable"
      | "embedding_invalid_response",
    public readonly retryAfterMs?: number,
  ) {
    super("Embedding operation could not complete.");
  }
}
