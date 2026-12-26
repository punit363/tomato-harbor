import {
  embeddingVectorSchema,
  vectorKeySchema,
  vectorPutSchema,
  vectorSearchSchema,
} from "@tomato/contracts";
import { VectorStoreError } from "./vector.types.js";

// pgvector stores float32 coordinates. Normalize before rounding to protect cosine math
// from finite overflow/underflow, and canonicalize retries at the actual storage precision.
export const vectorLiteral = (values: readonly number[]): string => {
  const parsed = embeddingVectorSchema.safeParse(values);

  if (!parsed.success) throw new VectorStoreError("invalid_vector_input");

  const input = parsed.data;
  const scale = Math.max(...input.map((value) => Math.abs(value)));

  if (scale === 0) throw new VectorStoreError("invalid_vector_input");

  const scaled = input.map((value) => value / scale);
  const norm = Math.hypot(...scaled);

  return JSON.stringify(scaled.map((value) => Math.fround(value / norm)));
};

export const vectorKey = (input: unknown) => {
  const parsed = vectorKeySchema.safeParse(input);

  if (!parsed.success) throw new VectorStoreError("invalid_vector_input");

  return parsed.data;
};

export const vectorPut = (input: unknown) => {
  const parsed = vectorPutSchema.safeParse(input);

  if (!parsed.success) throw new VectorStoreError("invalid_vector_input");

  return { ...parsed.data, literal: vectorLiteral(parsed.data.vector) };
};

export const vectorSearch = (input: unknown) => {
  const parsed = vectorSearchSchema.safeParse(input);

  if (!parsed.success) throw new VectorStoreError("invalid_vector_input");

  return { ...parsed.data, literal: vectorLiteral(parsed.data.vector) };
};
