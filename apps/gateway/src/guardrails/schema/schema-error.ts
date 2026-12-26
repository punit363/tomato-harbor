export class SchemaValidationError extends Error {
  constructor(
    public readonly code:
      | "schema_invalid"
      | "schema_limit"
      | "schema_output_invalid"
      | "schema_output_limit"
      | "schema_validation_unavailable",
    public readonly status: 400 | 502 | 503,
  ) {
    super("Structured output could not be validated.");
  }
}
