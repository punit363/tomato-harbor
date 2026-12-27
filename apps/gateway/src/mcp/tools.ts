import { z } from "zod";
import type { OperatorPath } from "../operator/paths.js";

const team = z.uuid().optional();
const period = z
  .enum(["today", "yesterday", "last_24_hours"])
  .default("last_24_hours");
const windowArguments = z.strictObject({ team_id: team, period });
const teamArguments = z.strictObject({ team_id: team });
const noArguments = z.strictObject({});
const day = 86_400_000;

const inputSchema = (window: boolean, teamId: boolean) => ({
  type: "object",
  properties: {
    ...(teamId
      ? {
          team_id: {
            type: "string",
            format: "uuid",
            description: "Optional team UUID.",
          },
        }
      : {}),
    ...(window
      ? {
          period: {
            type: "string",
            enum: ["today", "yesterday", "last_24_hours"],
            default: "last_24_hours",
            description: "UTC reporting window.",
          },
        }
      : {}),
  },
  additionalProperties: false,
});

const tools = [
  {
    name: "get_team_spend",
    path: "team-spend",
    description: "Rank the top teams by confirmed INR spend in a UTC period.",
    schema: windowArguments,
    inputSchema: inputSchema(true, true),
  },
  {
    name: "get_provider_health",
    path: "providers",
    description:
      "Read the observed circuit-breaker state for configured models.",
    schema: noArguments,
    inputSchema: inputSchema(false, false),
  },
  {
    name: "get_expensive_requests",
    path: "expensive-requests",
    description:
      "Read the request IDs with highest confirmed spend from persisted traces.",
    schema: windowArguments,
    inputSchema: inputSchema(true, true),
  },
  {
    name: "get_cache_metrics",
    path: "cache",
    description:
      "Read exact and semantic cache hit rates and estimated gross savings.",
    schema: windowArguments,
    inputSchema: inputSchema(true, true),
  },
  {
    name: "get_budget_status",
    path: "budgets",
    description:
      "Rank active teams by current UTC month budget utilization, including held amounts.",
    schema: teamArguments,
    inputSchema: inputSchema(false, true),
  },
] as const;

export const toolList = tools.map(({ name, description, inputSchema }) => ({
  name,
  description,
  inputSchema,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
  },
}));

const toolCall = z.strictObject({
  name: z.string().max(80),
  arguments: z.unknown().optional(),
});

export type OperatorRead = (
  path: OperatorPath,
  query: URLSearchParams,
) => Promise<unknown>;

const error = (message: string) => ({
  isError: true,
  content: [{ type: "text", text: message }],
});

export const invokeTool = async (
  params: unknown,
  read: OperatorRead,
  now = new Date(),
) => {
  const parsed = toolCall.safeParse(params);

  if (!parsed.success) return error("Invalid tool call.");

  const tool = tools.find((item) => item.name === parsed.data.name);

  if (!tool) return error("Unknown tool.");

  const args = tool.schema.safeParse(
    parsed.data.arguments === undefined ? {} : parsed.data.arguments,
  );

  if (!args.success) return error("Invalid tool arguments.");

  const search = new URLSearchParams();

  if ("team_id" in args.data && args.data.team_id)
    search.set("teamId", args.data.team_id);

  if ("period" in args.data) {
    const value = args.data.period;
    const midnight = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
    );
    const from =
      value === "last_24_hours"
        ? now.getTime() - day
        : value === "yesterday"
          ? midnight - day
          : midnight;
    const to = value === "yesterday" ? midnight : now.getTime();

    search.set("from", new Date(from).toISOString());
    search.set("to", new Date(Math.max(to, from + 1)).toISOString());
  }

  try {
    const data = await read(tool.path, search);

    return { content: [{ type: "text", text: JSON.stringify(data) }] };
  } catch {
    return error("Operator analytics are unavailable.");
  }
};
