import { redactRequest } from "../guardrails/pii/redact-request.js";
import { EmbeddingError } from "./embedding-error.js";

const markers = /\[(?:PHONE|EMAIL|AADHAAR|PAN)\]/u;

export const assertEmbeddingInput = (text: string) => {
  if (typeof text !== "string" || !text.trim())
    throw new EmbeddingError("embedding_input_invalid");

  if (Buffer.byteLength(text) > 16384)
    throw new EmbeddingError("embedding_input_too_long");

  if (markers.test(text))
    throw new EmbeddingError("embedding_input_ineligible");

  try {
    const inspected = redactRequest({
      messages: [{ role: "user", content: text }],
    });

    // Personalized/redacted questions must not collapse to a shared cache candidate.
    if (Object.values(inspected.counts).some((count) => count > 0))
      throw new EmbeddingError("embedding_input_ineligible");
  } catch {
    throw new EmbeddingError("embedding_input_ineligible");
  }
};
