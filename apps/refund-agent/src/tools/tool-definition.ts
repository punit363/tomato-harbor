import { z } from "zod";
import type { AgentTool, AgentToolResult } from "../agent-protocol.js";

export const toolError = (code: string): AgentToolResult => ({
  ok: false,
  code,
});

export const toolData = (data: unknown): AgentToolResult => ({
  ok: true,
  data,
});

export const defineTool = <Schema extends z.ZodObject>(
  name: string,
  description: string,
  schema: Schema,
  execute: (input: z.infer<Schema>) => Promise<AgentToolResult>,
): AgentTool => {
  const parameters = z.toJSONSchema(schema, { target: "draft-7" });

  delete parameters.$schema;

  return {
    definition: {
      type: "function",
      function: { name, description, parameters },
    },
    run: async (input) => {
      const parsed = schema.safeParse(input);

      return parsed.success
        ? execute(parsed.data)
        : toolError("invalid_arguments");
    },
  };
};
