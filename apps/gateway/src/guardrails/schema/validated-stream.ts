import type { ChatCompletionChunk } from "openai/resources/chat/completions";
import { SchemaValidationError } from "./schema-error.js";
import { OUTPUT_LIMIT, type OutputValidator } from "./validate-output.js";

// This generator deliberately buffers schema-constrained output before yielding any event.
export const validatedStream = async function* (
  source: AsyncIterable<ChatCompletionChunk>,
  validator: OutputValidator,
  signal: AbortSignal,
  repair?: (
    content: string,
    error: unknown,
  ) => AsyncIterable<ChatCompletionChunk>,
): AsyncIterable<ChatCompletionChunk> {
  const chunks: ChatCompletionChunk[] = [];
  const text: string[] = [];
  let bytes = 0;
  let finished = false;
  let invalid = false;
  let identity: string | undefined;

  for await (const chunk of source) {
    signal.throwIfAborted();

    bytes += Buffer.byteLength(JSON.stringify(chunk));

    if (bytes > OUTPUT_LIMIT * 2 || chunks.length >= 8192)
      throw new SchemaValidationError("schema_output_limit", 502);

    const current = JSON.stringify([chunk.id, chunk.model, chunk.created]);

    if (identity !== undefined && identity !== current) invalid = true;

    identity = current;
    chunks.push(chunk);

    if (chunk.choices.length === 0) continue;

    const choice = chunk.choices[0]!;
    const delta = choice.delta;

    if (
      chunk.choices.length !== 1 ||
      choice.index !== 0 ||
      finished ||
      (delta.role !== undefined && delta.role !== "assistant") ||
      delta.refusal != null ||
      delta.tool_calls?.length ||
      delta.function_call ||
      (delta.content != null && typeof delta.content !== "string")
    )
      invalid = true;

    if (typeof delta.content === "string") text.push(delta.content);

    if (choice.finish_reason !== null) {
      finished = true;

      if (choice.finish_reason !== "stop") invalid = true;
    }
  }

  if (!finished || invalid)
    throw new SchemaValidationError("schema_output_invalid", 502);

  const content = text.join("");

  try {
    await validator.content(content, signal);
  } catch (error) {
    if (!repair) throw error;

    yield* repair(content, error);

    return;
  }

  for (const chunk of chunks) {
    signal.throwIfAborted();

    yield chunk;
  }
};
