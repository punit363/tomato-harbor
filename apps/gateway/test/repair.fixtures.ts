import type { ChatCompletion } from "openai/resources/chat/completions";
import type { ChatRequest } from "../src/providers/provider.types.js";
import type { TraceEvent } from "@tomato/contracts";
import {
  chatFixture,
  fakeProvider,
  completion,
  chunk,
} from "./chat.fixtures.js";
import { liveBudgetStore } from "./live-budget.fixtures.js";
import { emptyTopicStore } from "./topic-policy.fake.js";

export const repairFormat = {
  type: "json_schema" as const,
  json_schema: {
    name: "decision",
    schema: {
      type: "object",
      properties: { approved: { type: "boolean" }, amount: { type: "number" } },
      required: ["approved", "amount"],
      additionalProperties: false,
    },
  },
};
export const initialInvalid =
  '{"approved":"private-invalid-answer","amount":250}';
export const repairedValid = '{"approved":true,"amount":250}';

export const answer = (content: string): ChatCompletion => ({
  ...completion,
  choices: [
    {
      ...completion.choices[0]!,
      message: { ...completion.choices[0]!.message, content },
    },
  ],
});

export const repairFixture = (
  respond: (
    index: number,
    input: ChatRequest,
    signal?: AbortSignal,
  ) => Promise<ChatCompletion> = async (index) =>
    answer(index === 0 ? initialInvalid : repairedValid),
  tokenLimit: bigint | null = null,
) => {
  const inputs: ChatRequest[] = [];
  const events: TraceEvent[] = [];
  const budgets = liveBudgetStore(tokenLimit);
  const topics = emptyTopicStore();
  const execute = async (request: ChatRequest, signal?: AbortSignal) => {
    const index = inputs.length;

    inputs.push(structuredClone(request));

    return respond(index, request, signal);
  };
  const f = chatFixture(
    [
      fakeProvider({
        complete: execute,
        stream: async function* (input, signal) {
          const result = await execute(input, signal);
          const choice = result.choices[0]!;

          yield {
            ...chunk,
            id: inputs.length === 1 ? "initial" : "repaired",
            choices: [
              {
                index: 0,
                delta: {
                  role: "assistant",
                  content: choice.message.content,
                  refusal: choice.message.refusal,
                  tool_calls: choice.message.tool_calls?.flatMap(
                    (tool, index) =>
                      tool.type === "function" ? [{ ...tool, index }] : [],
                  ),
                },
                finish_reason: null,
              },
            ],
          };
          yield {
            ...chunk,
            id: inputs.length === 1 ? "initial" : "repaired",
            choices: [
              { index: 0, delta: {}, finish_reason: choice.finish_reason },
            ],
          };
          yield {
            ...chunk,
            id: inputs.length === 1 ? "initial" : "repaired",
            choices: [],
            usage: result.usage,
          };
        },
      }),
    ],
    false,
    undefined,
    undefined,
    60,
    budgets.store,
    undefined,
    { emit: (event) => events.push(event) },
    undefined,
    topics,
  );
  const send = (stream = false, extra: Record<string, unknown> = {}) =>
    f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload: {
        model: "auto",
        messages: [{ role: "user", content: "Refund decision" }],
        response_format: repairFormat,
        stream,
        ...(stream ? { stream_options: { include_usage: true } } : {}),
        ...extra,
      },
    });

  return { ...f, inputs, events, budgets, topics, send };
};
