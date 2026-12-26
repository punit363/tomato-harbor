import { z } from "zod";

export const routeNameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,63}$/)
  .refine((name) => name !== "default");

export const routingStrategySchema = z.enum([
  "priority",
  "cheapest",
  "fastest",
  "quality",
]);

export const routingPolicySchema = z
  .strictObject({
    strategy: routingStrategySchema,
    candidates: z
      .array(
        z.strictObject({
          provider: z.enum(["openai", "gemini"]),
          model: z.string().trim().min(1).max(256),
          qualityScore: z.number().finite().min(0).max(1).optional(),
        }),
      )
      .min(1)
      .max(10),
  })
  .refine(
    (policy) =>
      new Set(policy.candidates.map((candidate) => candidate.provider)).size ===
      policy.candidates.length,
  )
  .refine(
    (policy) =>
      policy.strategy !== "quality" ||
      policy.candidates.every(
        (candidate) => candidate.qualityScore !== undefined,
      ),
  );

export const routingConfigurationSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    defaultPolicy: routingPolicySchema,
    routes: z
      .array(
        z.strictObject({ name: routeNameSchema, policy: routingPolicySchema }),
      )
      .max(20),
  })
  .refine(
    (config) =>
      new Set(config.routes.map((route) => route.name)).size ===
      config.routes.length,
  );

export type RoutingPolicy = z.infer<typeof routingPolicySchema>;
export type RoutingConfiguration = z.infer<typeof routingConfigurationSchema>;
