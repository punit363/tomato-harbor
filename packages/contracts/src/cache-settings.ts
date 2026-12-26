import { z } from "zod";

export const cacheTtlSchema = z.number().int().min(1).max(86400);
export const cacheSettingsSchema = z.strictObject({
  ttlSeconds: cacheTtlSchema,
  minSimilarity: z.number().finite().min(0.8).max(1),
});
export const defaultCacheSettings = Object.freeze({
  ttlSeconds: 3600,
  minSimilarity: 0.94,
});
export const cacheSettingsViewSchema = cacheSettingsSchema.extend({
  teamId: z.uuid(),
  revision: z.number().int().min(0).max(2147483647),
  updatedAt: z.iso.datetime().nullable(),
});
export type CacheSettings = z.infer<typeof cacheSettingsSchema>;
export type CacheSettingsView = z.infer<typeof cacheSettingsViewSchema>;
