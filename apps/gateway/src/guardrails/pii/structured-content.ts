import { inspectJsonSource } from "./inspect-json-source.js";
import { redactText } from "./redact-text.js";
import {
  emptyCounts,
  PiiRedactionError,
  type RedactionCounts,
} from "./pii.types.js";

type Mode = "content" | "protected" | "schema";
const annotations = new Set(["title", "description", "$comment", "examples"]);
const schemaMaps = new Set([
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
  "dependentSchemas",
  "dependencies",
]);
const schemaValues = new Set([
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

const total = (counts: RedactionCounts) =>
  Object.values(counts).reduce((sum, count) => sum + count, 0);

export const createContentRedactor = () => {
  const counts = emptyCounts();
  let nodes = 0;
  let characters = 0;

  const budget = (depth: number, length = 0) => {
    nodes += 1;
    characters += length;

    if (depth > 32 || nodes > 10000 || characters > 2_097_152)
      throw new PiiRedactionError("pii_redaction_limit");
  };

  const text = (
    value: string,
    mode: "content" | "protected",
    depth: number,
  ): string => {
    budget(depth, value.length);

    let parsed = false;
    let decoded: unknown;

    if (["{", "[", '"'].includes(value.trimStart()[0] ?? "")) {
      try {
        decoded = JSON.parse(value);
        parsed = true;
      } catch {
        // Non-JSON content is scanned as plain text; arbitrary escape encodings are not decoded.
      }
    }

    if (parsed) {
      inspectJsonSource(value, (relativeDepth) =>
        budget(depth + relativeDepth),
      );

      const rawMatches = total(redactText(value).counts);

      if (mode === "protected" && rawMatches)
        throw new PiiRedactionError("pii_protected_field");

      const before = total(counts);
      const cleaned = walk(decoded, mode, depth + 1);
      const changed = total(counts) !== before;
      const serialized = JSON.stringify(cleaned);

      // Duplicate keys can discard raw values during parsing. Never return a raw secret again,
      // or serialize a supported identifier that traversal could not safely transform.
      if ((!changed && rawMatches) || total(redactText(serialized).counts)) {
        throw new PiiRedactionError("pii_unsafe_structure");
      }

      return changed ? serialized : value;
    }

    const result = redactText(value);

    if (mode === "protected" && total(result.counts))
      throw new PiiRedactionError("pii_protected_field");

    for (const kind of ["email", "phone", "aadhaar", "pan"] as const)
      counts[kind] += result.counts[kind];

    return result.text;
  };

  const object = (
    value: Record<string, unknown>,
    mode: Mode,
    depth: number,
  ): Record<string, unknown> => {
    const output = Object.create(null) as Record<string, unknown>;

    for (const [key, child] of Object.entries(value)) {
      const nextKey = text(
        key,
        mode === "content" ? "content" : "protected",
        depth + 1,
      );

      if (Object.hasOwn(output, nextKey))
        throw new PiiRedactionError("pii_unsafe_structure");

      if (
        mode === "schema" &&
        schemaMaps.has(key) &&
        child &&
        typeof child === "object" &&
        !Array.isArray(child)
      ) {
        const map = Object.create(null) as Record<string, unknown>;

        for (const [name, schema] of Object.entries(child)) {
          text(name, "protected", depth + 1);
          map[name] = walk(schema, "schema", depth + 1);
        }

        output[nextKey] = Object.fromEntries(Object.entries(map));
      } else {
        const nextMode =
          mode === "schema"
            ? annotations.has(key)
              ? "content"
              : schemaValues.has(key)
                ? "schema"
                : "protected"
            : mode;

        output[nextKey] = walk(child, nextMode, depth + 1);
      }
    }

    return Object.fromEntries(Object.entries(output));
  };

  const walk = (value: unknown, mode: Mode, depth: number): unknown => {
    budget(depth);

    if (typeof value === "string")
      return text(value, mode === "schema" ? "protected" : mode, depth);

    if (typeof value === "number") {
      const result = redactText(String(value));

      if (total(result.counts)) {
        if (mode !== "content")
          throw new PiiRedactionError("pii_protected_field");

        if (!Number.isSafeInteger(value))
          throw new PiiRedactionError("pii_unsafe_structure");

        for (const kind of ["email", "phone", "aadhaar", "pan"] as const)
          counts[kind] += result.counts[kind];

        return result.text;
      }
    }

    if (Array.isArray(value))
      return value.map((child) => walk(child, mode, depth + 1));

    if (value && typeof value === "object")
      return object(value as Record<string, unknown>, mode, depth);

    return value;
  };

  return {
    counts,
    content: (value: unknown) => walk(value, "content", 0),
    protected: (value: unknown) => walk(value, "protected", 0),
    schema: (value: unknown) => walk(value, "schema", 0),
  };
};
