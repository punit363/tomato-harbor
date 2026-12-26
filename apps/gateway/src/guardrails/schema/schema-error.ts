import type { RepairFeedback } from "./repair-feedback.js";

export class SchemaValidationError extends Error {
  constructor(
    public readonly code:
      | "schema_invalid"
      | "schema_limit"
      | "schema_output_invalid"
      | "schema_output_limit"
      | "schema_validation_unavailable",
    public readonly status: 400 | 502 | 503,
    public readonly feedback?: RepairFeedback,
  ) {
    super("Structured output could not be validated.");
  }
}
