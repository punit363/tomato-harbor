import { z } from "zod";
import type {
  ChatCompletionFunctionTool,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";

const signature = z.object({
  google: z.object({ thought_signature: z.string().min(1).max(65536) }),
});

const toolCall = z.object({
  id: z.string().min(1).max(128),
  type: z.literal("function"),
  function: z.object({
    name: z.string().min(1).max(64),
    arguments: z.string().max(8192),
  }),
  extra_content: signature.optional(),
});

export const completionSchema = z.object({
  choices: z.tuple([
    z.object({
      finish_reason: z.enum([
        "stop",
        "tool_calls",
        "length",
        "content_filter",
        "function_call",
      ]),
      message: z.object({
        role: z.literal("assistant"),
        content: z.string().max(8192).nullable(),
        refusal: z.string().max(8192).nullable().optional(),
        tool_calls: z.array(toolCall).min(1).max(4).optional(),
        extra_content: signature.optional(),
      }),
    }),
  ]),
});

export type AgentTurn = z.infer<typeof completionSchema>["choices"][0];
export type AgentMessage = ChatCompletionMessageParam;
export type AgentToolDefinition = ChatCompletionFunctionTool;
export type AgentToolResult =
  { ok: true; data: unknown } | { ok: false; code: string };

export type AgentTool = {
  definition: AgentToolDefinition;
  run: (input: unknown) => Promise<AgentToolResult>;
};

export type AgentGateway = (input: {
  messages: AgentMessage[];
  tools: AgentToolDefinition[];
  sessionId: string;
  signal?: AbortSignal;
}) => Promise<
  | { ok: true; turn: AgentTurn; requestId?: string }
  | {
      ok: false;
      code: "gateway_error" | "invalid_response";
      requestId?: string;
    }
>;
