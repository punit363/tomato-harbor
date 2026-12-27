import { z } from "zod";

const cliEnvironment = z.object({
  DATABASE_URL: z.string().min(1),
  REFUND_AGENT_GATEWAY_ORIGIN: z.string().min(1),
  REFUND_AGENT_TEAM_KEY: z.string().min(1),
  REFUND_AGENT_CUSTOMER_ID: z.enum(["demo-alex", "demo-sam"]),
});

export const readRefundAgentConfig = (
  env: Record<string, string | undefined>,
) => {
  const parsed = cliEnvironment.safeParse(env);

  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(","));

    throw new Error(
      "Missing or invalid refund demo configuration: " + fields.join(", "),
    );
  }

  return parsed.data;
};
