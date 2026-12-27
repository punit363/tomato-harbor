import { z } from "zod";

const provider = z.enum(["openai", "gemini"]);
const percent = z.number().int().min(0).max(100);

export const experimentSettingsSchema = z.strictObject({
  ab: z
    .array(
      z
        .strictObject({
          id: z.uuid().transform((value) => value.toLowerCase()),
          teamId: z.uuid().transform((value) => value.toLowerCase()),
          a: provider,
          b: provider,
          variantBPercent: percent,
        })
        .refine(({ a, b }) => a !== b),
    )
    .max(40)
    .default([])
    .refine(
      (items) =>
        new Set(items.map((item) => item.id)).size === items.length &&
        new Set(items.map((item) => item.teamId)).size === items.length,
    ),
  shadow: z
    .strictObject({
      id: z.uuid().transform((value) => value.toLowerCase()),
      teamId: z.uuid().transform((value) => value.toLowerCase()),
      provider,
      model: z.string().trim().min(1).max(256),
      samplePercent: percent,
    })
    .optional(),
});

export type ExperimentSettings = z.infer<typeof experimentSettingsSchema>;
export type ShadowSettings = NonNullable<ExperimentSettings["shadow"]>;
