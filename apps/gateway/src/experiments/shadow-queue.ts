import type { RedisCommands } from "../redis/redis.types.js";
import { SHADOW_STREAM, type ShadowJob } from "./shadow-job.js";

export type ShadowPublisher = (job: ShadowJob) => void;

export const createShadowPublisher = (
  redis: RedisCommands,
): ShadowPublisher => {
  let active = 0;

  return (job) => {
    if (active >= 16) return;

    active += 1;
    queueMicrotask(() => {
      void redis
        .send("XADD", [
          SHADOW_STREAM,
          "MAXLEN",
          "~",
          "500",
          "*",
          "job",
          JSON.stringify(job),
        ])
        .catch(() => undefined)
        .finally(() => {
          active -= 1;
        });
    });
  };
};
