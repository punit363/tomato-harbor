import { createHash, randomUUID } from "node:crypto";
import type { Identity } from "@tomato/database";
import type { RedisCommands } from "../redis/redis.types.js";
import type { RateLimitStore } from "./rate-limit.types.js";
import { rateLimitScript } from "./rate-limit-script.js";

export const rateLimitKey = (identity: Pick<Identity, "teamId" | "keyId">) =>
  `tomato:rpm:${createHash("sha256")
    .update(JSON.stringify([identity.teamId, identity.keyId]))
    .digest("hex")}`;

export const createRedisRateLimitStore = (
  redis: RedisCommands,
): RateLimitStore => ({
  consume: async (identity) => {
    const limit = identity.rpm;

    if (limit === null) return { allowed: true, retryAfterMs: 0 };

    if (!Number.isInteger(limit) || limit < 0 || limit > 2147483647) {
      throw new Error("Invalid RPM allowance");
    }

    // Zero requires an administrative change; the rolling window cannot help.
    if (limit === 0) return { allowed: false, retryAfterMs: 0 };

    const result = await redis.send("EVAL", [
      rateLimitScript,
      "1",
      rateLimitKey(identity),
      String(limit),
      "60000",
      randomUUID(),
    ]);

    if (
      !Array.isArray(result) ||
      result.length !== 2 ||
      ![0, 1].includes(result[0]) ||
      !Number.isInteger(result[1]) ||
      result[1] < 0 ||
      result[1] > 60000 ||
      (result[0] === 1 ? result[1] !== 0 : result[1] === 0)
    ) {
      throw new Error("Invalid rate limit storage response");
    }

    return { allowed: result[0] === 1, retryAfterMs: result[1] };
  },
});
