import { z } from "zod";

export const keyInput = z
  .object({
    name: z.string().trim().min(1).max(100).default("Default"),
    rpm: z.number().int().min(0).max(2147483647).nullable().default(60),
  })
  .strict();
export const teamInput = keyInput.extend({
  name: z.string().trim().min(1).max(100),
});
export const keyParams = z.object({
  teamId: z.uuid(),
  keyId: z.uuid().optional(),
});
