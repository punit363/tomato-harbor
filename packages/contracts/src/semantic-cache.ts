import { cacheTtlSchema } from "./cache-settings.js";
import { z } from "zod";
import {
  vectorKeySchema,
  vectorPutSchema,
  vectorSearchSchema,
} from "./embeddings.js";

export const faqIntentSchema = z.enum([
  "refund-policy",
  "refund-timing",
  "payment-methods",
  "support-hours",
]);
export type FaqIntent = z.infer<typeof faqIntentSchema>;

const binding = {
  contextHash: z
    .string()
    .length(64)
    .regex(/^[a-f0-9]{64}$/),
  intent: faqIntentSchema,
};
const answer = {
  model: z.string().min(1).max(256),
  content: z.string().min(1).max(65536),
};

export const semanticCachePutSchema = vectorPutSchema.extend({
  ttlSeconds: cacheTtlSchema.default(3600),
  ...binding,
  ...answer,
});
export const semanticCacheSearchSchema = vectorSearchSchema
  .omit({ limit: true })
  .extend({
    ...binding,
    minSimilarity: z.number().finite().min(0).max(1).default(0.94),
  });
export const semanticCacheEntrySchema = vectorKeySchema.extend({
  ...binding,
  ...answer,
  createdAt: z.date(),
  expiresAt: z.date(),
});
export const semanticCacheMatchSchema = semanticCacheEntrySchema.extend({
  similarity: z.number().finite().min(-1).max(1),
});
export type SemanticCachePut = z.input<typeof semanticCachePutSchema>;
export type SemanticCacheSearch = z.input<typeof semanticCacheSearchSchema>;
export type SemanticCacheEntry = z.infer<typeof semanticCacheEntrySchema>;
export type SemanticCacheMatch = z.infer<typeof semanticCacheMatchSchema>;
