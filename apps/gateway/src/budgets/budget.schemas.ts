import { z } from "zod";
import { decimalUnits } from "../pricing/decimal.js";

const maximum = 9223372036854775807n;
const tokenLimit = z
  .string()
  .regex(/^(0|[1-9]\d{0,18})$/)
  .transform(BigInt)
  .refine((value) => value <= maximum);
export const inrLimit = z
  .string()
  .regex(/^(0|[1-9]\d{0,9})(\.\d{1,9})?$/)
  .transform(decimalUnits)
  .refine((value) => value <= maximum);

export const budgetInputSchema = z.strictObject({
  token_limit: tokenLimit.nullable(),
  budget_inr: inrLimit.nullable(),
});
export const budgetTeamSchema = z.object({ teamId: z.uuid() });
