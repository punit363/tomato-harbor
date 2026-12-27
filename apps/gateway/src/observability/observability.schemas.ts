import { traceSessionIdSchema } from "@tomato/contracts/trace-events";
import { z } from "zod";

const cursorSchema = z.strictObject({
  occurredAt: z.iso.datetime(),
  eventId: z.uuid(),
});
const shared = {
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  teamId: z
    .uuid()
    .transform((id) => id.toLowerCase())
    .optional(),
};
const limit = z
  .string()
  .regex(/^[1-9]\d{0,2}$/)
  .transform(Number)
  .pipe(z.number().max(100))
  .default(50);

export const windowSchema = z.strictObject(shared);
const traceSearchFields = z.strictObject({
  ...shared,
  sessionId: traceSessionIdSchema.optional(),
  limit,
  status: z.enum(["success", "error", "cancelled"]).optional(),
  provider: z.enum(["openai", "gemini"]).optional(),
  cursor: z
    .string()
    .max(512)
    .transform((value, context) => {
      try {
        const parsed = cursorSchema.safeParse(
          JSON.parse(Buffer.from(value, "base64url").toString()),
        );

        if (parsed.success) return parsed.data;
      } catch {
        // Cursor contents are untrusted and must never be echoed in errors.
      }

      context.addIssue({ code: "custom", message: "Invalid cursor" });

      return z.NEVER;
    })
    .optional(),
});

export const searchSchema = traceSearchFields.refine(
  (filters) => !filters.sessionId || Boolean(filters.teamId),
);

export const spendSchema = z.strictObject({
  ...shared,
  limit,
  afterTeamId: z
    .uuid()
    .transform((id) => id.toLowerCase())
    .optional(),
});

export const resolveWindow = (
  input: z.infer<typeof windowSchema>,
  now = Date.now(),
) => {
  const to = input.to ? new Date(input.to) : new Date(now);
  const from = input.from
    ? new Date(input.from)
    : new Date(to.getTime() - 86_400_000);
  const duration = to.getTime() - from.getTime();

  if (duration <= 0 || duration > 31 * 86_400_000) return null;

  return { from, to, ...(input.teamId ? { teamId: input.teamId } : {}) };
};
