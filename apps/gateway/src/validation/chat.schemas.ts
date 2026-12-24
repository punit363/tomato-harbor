import { z } from "zod";
import { chatMessageSchema } from "./chat-messages.schemas.js";

const jsonObject = z.record(z.string(), z.unknown());
const functionTool = z.looseObject({
  type: z.literal("function"),
  function: z.looseObject({
    name: z.string().min(1),
    description: z.string().optional(),
    parameters: jsonObject.optional(),
    strict: z.boolean().nullable().optional(),
  }),
});

export const chatCompletionSchema = z
  .strictObject({
    model: z.string().trim().min(1),
    messages: z.array(chatMessageSchema).min(1),
    stream: z.boolean().default(false),
    stream_options: z
      .strictObject({ include_usage: z.boolean().optional() })
      .nullable()
      .optional(),
    tools: z.array(functionTool).optional(),
    tool_choice: z
      .union([
        z.enum(["none", "auto", "required"]),
        z.strictObject({
          type: z.literal("function"),
          function: z.strictObject({ name: z.string().min(1) }),
        }),
      ])
      .optional(),
    parallel_tool_calls: z.boolean().optional(),
    response_format: z
      .union([
        z.strictObject({ type: z.literal("text") }),
        z.strictObject({ type: z.literal("json_object") }),
        z.strictObject({
          type: z.literal("json_schema"),
          json_schema: z.strictObject({
            name: z.string().min(1),
            description: z.string().optional(),
            schema: jsonObject.optional(),
            strict: z.boolean().nullable().optional(),
          }),
        }),
      ])
      .optional(),
    max_tokens: z.number().int().positive().nullable().optional(),
    max_completion_tokens: z.number().int().positive().nullable().optional(),
    temperature: z.number().min(0).max(2).nullable().optional(),
    top_p: z.number().min(0).max(1).nullable().optional(),
    frequency_penalty: z.number().min(-2).max(2).nullable().optional(),
    presence_penalty: z.number().min(-2).max(2).nullable().optional(),
    stop: z
      .union([z.string(), z.array(z.string()).min(1).max(4)])
      .nullable()
      .optional(),
    seed: z.number().int().nullable().optional(),
    n: z.number().int().positive().nullable().optional(),
    user: z.string().optional(),
    reasoning_effort: z
      .enum(["none", "minimal", "low", "medium", "high", "xhigh"])
      .nullable()
      .optional(),
  })
  .refine((request) => request.stream || request.stream_options == null);

export type ChatCompletionInput = z.infer<typeof chatCompletionSchema>;
