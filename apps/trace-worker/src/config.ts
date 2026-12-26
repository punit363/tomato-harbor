import { randomUUID } from "node:crypto";
import { z } from "zod";

const dependencyUrl = (protocols: string[]) =>
  z.url().refine((value) => {
    try {
      const url = new URL(value);

      return protocols.includes(url.protocol) && !!url.hostname;
    } catch {
      return false;
    }
  });

const configSchema = z.object({
  DATABASE_URL: dependencyUrl(["postgres:", "postgresql:"]),
  REDIS_URL: dependencyUrl(["redis:", "rediss:"]),
});

export const readWorkerConfig = (env: Record<string, string | undefined>) => {
  const parsed = configSchema.safeParse(env);

  if (!parsed.success)
    throw new Error("Trace worker requires valid DATABASE_URL and REDIS_URL");

  return { ...parsed.data, consumer: `trace-worker-${randomUUID()}` };
};
