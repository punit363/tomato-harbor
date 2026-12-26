import { z } from "zod";

export const EMBEDDING_DIMENSIONS = 768;

export const embeddingProfileIdSchema = z
  .string()
  .length(77)
  .regex(/^embedding-v1-[a-f0-9]{64}$/);

const vectorUuid = z
  .uuid()
  .length(36)
  .transform((value) => value.toLowerCase());

export const embeddingVectorSchema = z
  .array(z.number().finite())
  .length(EMBEDDING_DIMENSIONS);
export const vectorScopeSchema = z.strictObject({
  teamId: vectorUuid,
  profileId: embeddingProfileIdSchema,
});
export const vectorKeySchema = vectorScopeSchema.extend({
  candidateId: vectorUuid,
});
export const vectorPutSchema = vectorKeySchema.extend({
  vector: embeddingVectorSchema,
});
export const vectorSearchSchema = vectorScopeSchema.extend({
  vector: embeddingVectorSchema,
  limit: z.number().int().min(1).max(20).default(5),
});
