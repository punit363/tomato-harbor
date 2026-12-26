import type { ChatCompletion } from "openai/resources/chat/completions";
import type { ChatRequest } from "../../providers/provider.types.js";
import { traceContext } from "../../tracing/trace.context.js";
import { SchemaValidationError } from "./schema-error.js";
import { runSchemaJob } from "./schema-job.js";

export const OUTPUT_LIMIT = 524288;

const decision = (
  status:
    | "pending"
    | "ready"
    | "valid"
    | "invalid_schema"
    | "invalid_output"
    | "limit"
    | "unavailable",
) => {
  const context = traceContext.getStore();

  if (context)
    context.schema = {
      schemaValidatorVersion: "ajv8-draft7-v1",
      schemaValidation: status,
    };
};

export const schemaFailure = (error: unknown) => {
  if (!(error instanceof SchemaValidationError)) return;

  decision(
    error.code === "schema_validation_unavailable"
      ? "unavailable"
      : error.code.endsWith("limit")
        ? "limit"
        : error.code === "schema_invalid"
          ? "invalid_schema"
          : "invalid_output",
  );
};

export interface OutputValidator {
  content: (content: string, signal?: AbortSignal) => Promise<void>;
  completion: (result: ChatCompletion, signal?: AbortSignal) => Promise<void>;
}

export const prepareOutputValidation = async (
  request: ChatRequest,
  signal?: AbortSignal,
): Promise<OutputValidator | undefined> => {
  if (request.response_format?.type !== "json_schema") return undefined;

  decision("pending");

  try {
    const schema = JSON.stringify(request.response_format.json_schema.schema);

    if (!schema) throw new SchemaValidationError("schema_invalid", 400);
    if (Buffer.byteLength(schema) > 32768)
      throw new SchemaValidationError("schema_limit", 400);

    await runSchemaJob({ schema }, signal);
    signal?.throwIfAborted();
    decision("ready");

    const content = async (value: string, abort?: AbortSignal) => {
      if (Buffer.byteLength(value) > OUTPUT_LIMIT)
        throw new SchemaValidationError("schema_output_limit", 502);

      await runSchemaJob({ schema, content: value }, abort);
      abort?.throwIfAborted();
      decision("valid");
    };

    return {
      content,
      completion: async (result, abort) => {
        const choice = result.choices[0];

        if (
          result.choices.length !== 1 ||
          choice?.index !== 0 ||
          choice.finish_reason !== "stop" ||
          choice.message.role !== "assistant" ||
          choice.message.refusal != null ||
          choice.message.tool_calls?.length ||
          choice.message.function_call ||
          typeof choice.message.content !== "string"
        )
          throw new SchemaValidationError("schema_output_invalid", 502);

        await content(choice.message.content, abort);
      },
    };
  } catch (error) {
    schemaFailure(error);

    throw error;
  }
};
