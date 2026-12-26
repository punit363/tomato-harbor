import { z } from "zod";
import type { ChatRequest } from "../../providers/provider.types.js";
import { BudgetExecutionError } from "./budget-execution-error.js";

const messageFields = new Set([
  "role",
  "content",
  "name",
  "tool_call_id",
  "tool_calls",
  "refusal",
  "extra_content",
]);
const toolFields = new Set(["id", "type", "function", "extra_content"]);
const unsupported = (): never => {
  throw new BudgetExecutionError("budget_request_unsupported", 400);
};
const checkExtension = (value: unknown) => {
  if (value === undefined) return;

  const signature = z
    .strictObject({ google: z.strictObject({ thought_signature: z.string() }) })
    .safeParse(value);

  if (!signature.success) unsupported();
};

export const assertTextBillingProfile = (request: ChatRequest) => {
  if ((request.n ?? 1) !== 1) unsupported();

  for (const tool of request.tools ?? []) {
    if (tool.type !== "function") {
      throw new BudgetExecutionError("budget_request_unsupported", 400);
    }

    if (Object.keys(tool).some((key) => !["type", "function"].includes(key)))
      unsupported();
    if (
      Object.keys(tool.function).some(
        (key) => !["name", "description", "parameters", "strict"].includes(key),
      )
    )
      unsupported();
  }

  for (const message of request.messages) {
    const data = message as unknown as Record<string, unknown>;

    if (Object.keys(data).some((key) => !messageFields.has(key))) unsupported();

    checkExtension(data.extra_content);

    if (Array.isArray(data.content)) {
      for (const part of data.content) {
        const text = z
          .strictObject({ type: z.literal("text"), text: z.string() })
          .safeParse(part);

        if (!text.success) unsupported();
      }
    }

    if (Array.isArray(data.tool_calls)) {
      for (const tool of data.tool_calls) {
        if (Object.keys(tool).some((key) => !toolFields.has(key)))
          unsupported();

        const fn = z
          .strictObject({ name: z.string(), arguments: z.string() })
          .safeParse(tool.function);

        if (!fn.success) unsupported();

        checkExtension(tool.extra_content);
      }
    }
  }
};
