import type { ChatRequest } from "../../providers/provider.types.js";
import { inspectJsonSource } from "../pii/inspect-json-source.js";
import { PiiRedactionError } from "../pii/pii.types.js";
import { TopicGuardError } from "./topic-error.js";

const annotations = new Set(["description", "title", "$comment", "examples"]);
const maps = new Set([
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
  "dependentSchemas",
  "dependencies",
]);
const schemaChildren = new Set([
  "items",
  "contains",
  "not",
  "if",
  "then",
  "else",
  "additionalProperties",
  "propertyNames",
  "unevaluatedProperties",
  "unevaluatedItems",
  "contentSchema",
  "allOf",
  "anyOf",
  "oneOf",
  "prefixItems",
]);

export const inspectTopicContent = (
  request: ChatRequest,
  matches: (text: string) => boolean,
) => {
  let nodes = 0;
  let characters = 0;
  const visit = (depth: number, length = 0) => {
    nodes += 1;
    characters += length;

    if (depth > 32 || nodes > 10000 || characters > 2_097_152)
      throw new TopicGuardError("topics_scan_limit", 400);
  };

  const text = (value: string, depth: number) => {
    visit(depth, value.length);

    let parsed = false;
    let decoded: unknown;

    if (["{", "[", '"'].includes(value.trimStart()[0] ?? "")) {
      try {
        decoded = JSON.parse(value);
        parsed = true;
      } catch {
        // Malformed JSON is literal text, not an invitation to decode arbitrary encodings.
      }
    }

    if (parsed) {
      try {
        inspectJsonSource(value, (relative) => visit(depth + relative));
      } catch (error) {
        if (error instanceof TopicGuardError) throw error;

        throw new TopicGuardError(
          error instanceof PiiRedactionError &&
            error.code === "pii_redaction_limit"
            ? "topics_scan_limit"
            : "topics_invalid_content",
          400,
        );
      }

      data(decoded, depth + 1);

      return;
    }

    if (matches(value)) throw new TopicGuardError("topic_blocked", 403);
  };

  const data = (value: unknown, depth: number) => {
    visit(depth);

    if (typeof value === "string") text(value, depth);
    else if (
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    )
      text(String(value), depth);
    else if (Array.isArray(value))
      value.forEach((child) => data(child, depth + 1));
    else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        text(key, depth + 1);
        data(child, depth + 1);
      }
    }
  };

  const schema = (value: unknown, depth: number) => {
    visit(depth);

    if (Array.isArray(value)) {
      value.forEach((child) => schema(child, depth + 1));

      return;
    }

    if (!value || typeof value !== "object") return;

    for (const [key, child] of Object.entries(value)) {
      visit(depth + 1, key.length);

      if (annotations.has(key)) data(child, depth + 1);
      else if (
        maps.has(key) &&
        child &&
        typeof child === "object" &&
        !Array.isArray(child)
      )
        Object.values(child).forEach((nested) => schema(nested, depth + 1));
      else if (schemaChildren.has(key)) schema(child, depth + 1);
    }
  };

  for (const message of request.messages) {
    visit(0);

    const record = message as unknown as Record<string, unknown>;

    if (Array.isArray(record.content))
      text(
        record.content.map((part) => (part as { text: string }).text).join(""),
        0,
      );
    else if (typeof record.content === "string") text(record.content, 0);

    if (typeof record.refusal === "string") text(record.refusal, 0);

    if (Array.isArray(record.tool_calls)) {
      for (const call of record.tool_calls) {
        visit(1);
        text(
          (call as { function: { arguments: string } }).function.arguments,
          1,
        );
      }
    }
  }

  for (const tool of request.tools ?? []) {
    visit(0);

    if (tool.type !== "function") continue;

    if (tool.function.description) text(tool.function.description, 0);
    if (tool.function.parameters) schema(tool.function.parameters, 0);
  }

  const format = request.response_format;

  if (format?.type === "json_schema") {
    if (format.json_schema.description) text(format.json_schema.description, 0);
    if (format.json_schema.schema) schema(format.json_schema.schema, 0);
  }
};
