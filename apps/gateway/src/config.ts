import { z } from "zod";
import { experimentSettingsSchema } from "./experiments/settings.js";
import { inrLimit } from "./budgets/budget.schemas.js";
import { modelLimitsSchema } from "./budgets/execution/model-limits.js";
import { parsePricingConfig } from "./pricing/pricing-catalog.js";

const port = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(1).max(65535));
const optionalValue = z
  .string()
  .trim()
  .transform((value) => value || undefined);

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    GATEWAY_HOST: z.string().trim().min(1).default("127.0.0.1"),
    GATEWAY_PORT: port.default(4000),
    LOG_LEVEL: z
      .enum(["silent", "fatal", "error", "warn", "info", "debug", "trace"])
      .default("info"),
    ENABLE_EVAL_HOOKS: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
    EVAL_MAX_TEAMS: z
      .string()
      .regex(/^\d+$/)
      .transform(Number)
      .pipe(z.number().int().min(1).max(100))
      .default(20),
    EVAL_TOTAL_BUDGET_INR: inrLimit.default(0n),
    EVAL_DEFAULT_TEAM_BUDGET_INR: inrLimit.default(0n),
    DATABASE_URL: z
      .url()
      .refine(
        (value) =>
          ["postgres:", "postgresql:"].includes(new URL(value).protocol) &&
          !!new URL(value).hostname,
      )
      .optional(),
    REDIS_URL: z
      .url()
      .refine(
        (value) =>
          ["redis:", "rediss:"].includes(new URL(value).protocol) &&
          !!new URL(value).hostname,
      )
      .optional(),
    ADMIN_API_KEY: z
      .string()
      .trim()
      .transform((value) => value || undefined)
      .pipe(z.string().min(32).optional())
      .optional(),
    MCP_READ_API_KEY: optionalValue
      .pipe(z.string().min(32).optional())
      .optional(),
    BUDGET_MODEL_LIMITS_JSON: z
      .string()
      .trim()
      .max(262144)
      .optional()
      .transform((value, context) => {
        if (!value) return undefined;

        try {
          return modelLimitsSchema.parse(JSON.parse(value));
        } catch {
          context.addIssue({
            code: "custom",
            message: "Invalid model reservation limits",
          });
          return z.NEVER;
        }
      }),
    PRICING_CONFIG_JSON: z
      .string()
      .trim()
      .max(262144)
      .optional()
      .transform((value, context) => {
        if (!value) return undefined;

        try {
          return parsePricingConfig(value);
        } catch {
          context.addIssue({
            code: "custom",
            message: "Invalid pricing configuration",
          });
          return z.NEVER;
        }
      }),
    TOMATO_EXPERIMENTS_JSON: z
      .string()
      .trim()
      .max(32768)
      .optional()
      .transform((value, context) => {
        try {
          return experimentSettingsSchema.parse(value ? JSON.parse(value) : {});
        } catch {
          context.addIssue({
            code: "custom",
            message: "Invalid experiment settings",
          });

          return z.NEVER;
        }
      }),
    OPENAI_API_KEY: optionalValue.optional(),
    GEMINI_API_KEY: optionalValue.optional(),
    OPENAI_MODEL: optionalValue.optional(),
    GEMINI_MODEL: optionalValue.optional(),
    GEMINI_EMBEDDING_MODEL: z
      .literal("gemini-embedding-001")
      .default("gemini-embedding-001"),
  })
  .refine(
    (value) =>
      !value.MCP_READ_API_KEY || value.MCP_READ_API_KEY !== value.ADMIN_API_KEY,
    {
      path: ["MCP_READ_API_KEY"],
      message: "Operator credential must differ from the administrator key",
    },
  );

export type GatewayConfig = z.infer<typeof envSchema>;

export const readConfig = (
  env: Record<string, string | undefined>,
): GatewayConfig => {
  const result = envSchema.safeParse(env);

  if (!result.success) {
    // Report field names only. Validation diagnostics can contain secret values.
    const fields = [
      ...new Set(result.error.issues.map((issue) => issue.path.join("."))),
    ];

    throw new Error(
      `Invalid gateway configuration fields: ${fields.join(", ")}`,
    );
  }

  return result.data;
};
