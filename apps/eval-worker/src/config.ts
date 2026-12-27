import { randomUUID } from "node:crypto";
import { z } from "zod";

const parseUrl = (raw: string) => {
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
};

const dependency = (protocols: string[]) =>
  z.url().refine((raw) => {
    const url = parseUrl(raw);

    return (
      url !== undefined && protocols.includes(url.protocol) && !!url.hostname
    );
  });

const schema = z.object({
  DATABASE_URL: dependency(["postgres:", "postgresql:"]),
  REDIS_URL: dependency(["redis:", "rediss:"]),
  EVAL_GATEWAY_ORIGIN: dependency(["http:", "https:"]).refine((raw) => {
    const url = parseUrl(raw);

    return (
      url !== undefined &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === "/"
    );
  }),
  EVAL_REQUEST_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(2100)
    .max(15000)
    .default(2100),
  EVAL_CONCURRENCY: z.coerce.number().int().min(1).max(2).default(1),
});

export const readEvaluationConfig = (
  env: Record<string, string | undefined>,
) => {
  const parsed = schema.safeParse(env);

  if (!parsed.success)
    throw new Error("Evaluation worker configuration is invalid");

  return { ...parsed.data, consumer: `eval-worker-${randomUUID()}` };
};
