import { randomUUID } from "node:crypto";
import type {
  AgentGateway,
  AgentMessage,
  AgentTool,
  AgentToolResult,
} from "./agent-protocol.js";

const maxTurns = 8;
const maxTranscriptBytes = 512 * 1024;

const invoke = async (
  tool: AgentTool | undefined,
  raw: string,
): Promise<AgentToolResult> => {
  if (!tool) return { ok: false, code: "unknown_tool" };

  let input: unknown;

  try {
    input = JSON.parse(raw);
  } catch {
    return { ok: false, code: "invalid_arguments" };
  }

  try {
    const result = await tool.run(input);

    if (Buffer.byteLength(JSON.stringify(result)) > 8192) {
      return { ok: false, code: "tool_result_too_large" };
    }

    return result;
  } catch {
    return { ok: false, code: "tool_failed" };
  }
};

type ConversationOptions = {
  gateway: AgentGateway;
  tools: AgentTool[];
  instructions: string;
  sessionId?: string;
};

export const createRefundConversation = ({
  gateway,
  tools,
  instructions,
  sessionId = randomUUID(),
}: ConversationOptions) => {
  const registry = new Map(
    tools.map((tool) => [tool.definition.function.name, tool]),
  );
  const definitions = tools.map((tool) => tool.definition);
  const messages: AgentMessage[] = [{ role: "system", content: instructions }];
  const usedCallIds = new Set<string>();
  let usedTurns = 0;
  let active = false;
  let closed = false;

  const next = async (
    context: {
      sessionId: string;
      requestIds: string[];
      toolEvents: { name: string; outcome: string }[];
    },
    signal?: AbortSignal,
  ) => {
    const { requestIds, toolEvents } = context;

    while (usedTurns < maxTurns) {
      if (signal?.aborted) return { ...context, status: "cancelled" as const };

      if (Buffer.byteLength(JSON.stringify(messages)) > maxTranscriptBytes) {
        return { ...context, status: "transcript_limit" as const };
      }

      usedTurns += 1;

      const result = await gateway({
        messages,
        tools: definitions,
        sessionId,
        signal,
      });

      if (result.requestId) requestIds.push(result.requestId);

      if (signal?.aborted) return { ...context, status: "cancelled" as const };

      if (!result.ok) return { ...context, status: result.code };

      const { message: assistant, finish_reason: finish } = result.turn;

      if (finish === "stop" && !assistant.tool_calls?.length) {
        const reply = assistant.refusal || assistant.content;

        if (reply?.trim()) {
          messages.push(assistant);

          return { ...context, status: "answered" as const, reply };
        }
      }

      if (
        finish !== "tool_calls" ||
        !assistant.tool_calls?.length ||
        assistant.refusal
      ) {
        return { ...context, status: "invalid_response" as const };
      }

      if (usedTurns === maxTurns) break;

      for (const call of assistant.tool_calls) {
        if (usedCallIds.has(call.id))
          return { ...context, status: "invalid_response" as const };

        usedCallIds.add(call.id);
      }

      messages.push(assistant);

      for (const call of assistant.tool_calls) {
        if (signal?.aborted)
          return { ...context, status: "cancelled" as const };

        const tool = registry.get(call.function.name);
        const value = await invoke(tool, call.function.arguments);

        toolEvents.push({
          name: tool?.definition.function.name ?? "unknown",
          outcome: value.ok ? "ok" : value.code,
        });
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(value),
        });
      }
    }

    return { ...context, status: "turn_limit" as const };
  };

  const send = async (message: string, signal?: AbortSignal) => {
    const context = {
      sessionId,
      requestIds: [] as string[],
      toolEvents: [] as { name: string; outcome: string }[],
    };

    if (active || closed)
      return { ...context, status: "conversation_unavailable" as const };

    if (usedTurns >= maxTurns)
      return { ...context, status: "turn_limit" as const };

    if (!message.trim() || Buffer.byteLength(message) > 4096) {
      return { ...context, status: "invalid_input" as const };
    }

    active = true;
    messages.push({ role: "user", content: message });

    try {
      const result = await next(context, signal);

      closed = result.status !== "answered";

      return result;
    } catch (error) {
      closed = true;
      throw error;
    } finally {
      active = false;
    }
  };

  return { send, remainingTurns: () => maxTurns - usedTurns };
};

export const runRefundAgent = ({
  message,
  signal,
  ...options
}: ConversationOptions & { message: string; signal?: AbortSignal }) =>
  createRefundConversation(options).send(message, signal);
