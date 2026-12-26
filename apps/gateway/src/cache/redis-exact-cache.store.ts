import { cacheTtlSchema } from "@tomato/contracts";
import { z } from "zod";
import type { RedisCommands } from "../redis/redis.types.js";
import {
  EXACT_CACHE_MAX_BYTES,
  EXACT_CACHE_TTL_SECONDS,
  type ExactCacheStore,
} from "./exact-cache.types.js";

const keySchema = z
  .string()
  .regex(/^cache:exact:v1:[a-f0-9]{64}$/)
  .length(79);
const envelope = z.strictObject({
  version: z.literal(1),
  key: keySchema,
  expiresAt: z.number().int().positive().safe(),
  model: z.string().min(1).max(256),
  content: z.string().min(1).max(EXACT_CACHE_MAX_BYTES),
});

export const createRedisExactCache = (
  redis: RedisCommands,
): ExactCacheStore => ({
  get: async (key, ttlSeconds = EXACT_CACHE_TTL_SECONDS) => {
    if (!cacheTtlSchema.safeParse(ttlSeconds).success) return null;

    if (!keySchema.safeParse(key).success) return null;

    const raw = await redis.send("GETRANGE", [
      key,
      "0",
      String(EXACT_CACHE_MAX_BYTES),
    ]);

    if (
      typeof raw !== "string" ||
      Buffer.byteLength(raw) > EXACT_CACHE_MAX_BYTES
    )
      return null;

    try {
      const value = envelope.safeParse(JSON.parse(raw));
      const now = Date.now();

      if (
        !value.success ||
        value.data.key !== key ||
        value.data.expiresAt <= now ||
        value.data.expiresAt > now + ttlSeconds * 1000
      )
        return null;

      return { model: value.data.model, content: value.data.content };
    } catch {
      return null;
    }
  },

  put: async (key, value, ttlSeconds = EXACT_CACHE_TTL_SECONDS) => {
    if (!cacheTtlSchema.safeParse(ttlSeconds).success) return;

    const parsed = envelope.safeParse({
      version: 1,
      key,
      expiresAt: Date.now() + ttlSeconds * 1000,
      ...value,
    });

    if (!parsed.success) return;

    const serialized = JSON.stringify(parsed.data);

    if (Buffer.byteLength(serialized) > EXACT_CACHE_MAX_BYTES) return;

    await redis.send("SET", [key, serialized, "EX", String(ttlSeconds)]);
  },
});
