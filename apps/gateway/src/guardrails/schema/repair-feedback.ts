const keywords = [
  "type",
  "required",
  "additionalProperties",
  "enum",
  "const",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "pattern",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "uniqueItems",
  "items",
  "minProperties",
  "maxProperties",
  "anyOf",
  "oneOf",
  "allOf",
  "not",
] as const;

export type RepairFeedback =
  (typeof keywords)[number] | "invalid_json" | "schema_mismatch";

export const safeSchemaFeedback = (keyword: unknown): RepairFeedback =>
  keywords.includes(keyword as (typeof keywords)[number])
    ? (keyword as (typeof keywords)[number])
    : "schema_mismatch";
