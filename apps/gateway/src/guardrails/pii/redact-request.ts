import type { ChatRequest } from "../../providers/provider.types.js";
import { assertTextBillingProfile } from "../../budgets/execution/billing-profile.js";
import { createContentRedactor } from "./structured-content.js";
import { PiiRedactionError } from "./pii.types.js";

export const PII_VERSION = "patterns-v1" as const;

export const redactRequest = (request: ChatRequest) => {
  // Reject unsupported extension/content shapes instead of leaving an unchecked passthrough.
  assertTextBillingProfile(request);

  const redactor = createContentRedactor();

  const fields = (
    value: unknown,
    transform: (key: string, child: unknown) => unknown,
  ) =>
    Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, child]) => {
        redactor.protected(key);

        return [key, transform(key, child)];
      }),
    );

  const functionDefinition = (value: unknown) =>
    fields(value, (key, child) =>
      key === "description"
        ? redactor.content(child)
        : key === "parameters"
          ? redactor.schema(child)
          : redactor.protected(child),
    );

  const toolCall = (value: unknown) =>
    fields(value, (key, child) =>
      key === "function"
        ? fields(child, (field, data) =>
            field === "arguments"
              ? redactor.content(data)
              : redactor.protected(data),
          )
        : redactor.protected(child),
    );

  const message = (value: unknown) => {
    const original = value as Record<string, unknown>;
    const signed =
      original.extra_content !== undefined ||
      (Array.isArray(original.tool_calls) &&
        original.tool_calls.some(
          (call) =>
            (call as Record<string, unknown>).extra_content !== undefined,
        ));
    const before = Object.values(redactor.counts).reduce(
      (sum, count) => sum + count,
      0,
    );
    const transformed = fields(value, (key, child) => {
      if (key === "content" && Array.isArray(child)) {
        const original = child
          .map((part) => (part as { text: string }).text)
          .join("");
        const sanitized = redactor.content(original);

        return original === sanitized
          ? child.map((part) => ({ ...part }))
          : [{ type: "text", text: sanitized }];
      }

      if (key === "content" || key === "refusal")
        return redactor.content(child);

      if (key === "tool_calls" && Array.isArray(child))
        return child.map(toolCall);

      return redactor.protected(child);
    });
    const after = Object.values(redactor.counts).reduce(
      (sum, count) => sum + count,
      0,
    );

    if (signed && after !== before)
      throw new PiiRedactionError("pii_protected_field");

    return transformed;
  };

  try {
    const sanitized = fields(request, (key, child) => {
      if (key === "messages" && Array.isArray(child)) return child.map(message);
      if (key === "tools" && Array.isArray(child))
        return child.map((tool) =>
          fields(tool, (field, data) =>
            field === "function"
              ? functionDefinition(data)
              : redactor.protected(data),
          ),
        );

      if (key === "user") return redactor.content(child);

      if (key === "response_format" && child != null) {
        return fields(child, (field, data) =>
          field === "json_schema"
            ? fields(data, (name, content) =>
                name === "description"
                  ? redactor.content(content)
                  : name === "schema"
                    ? redactor.schema(content)
                    : redactor.protected(content),
              )
            : redactor.protected(data),
        );
      }

      return redactor.protected(child);
    });

    return {
      request: sanitized as unknown as ChatRequest,
      counts: { ...redactor.counts },
      version: PII_VERSION,
    };
  } catch (error) {
    if (error instanceof PiiRedactionError) throw error;

    throw new PiiRedactionError("pii_redaction_unavailable", 503);
  }
};
