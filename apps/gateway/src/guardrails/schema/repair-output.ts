import type {
  ChatCompletion,
  ChatCompletionChunk,
} from "openai/resources/chat/completions";
import type { TopicPolicyStore } from "@tomato/database";
import { BudgetExecutionError } from "../../budgets/execution/budget-execution-error.js";
import type {
  ChatRequest,
  LLMProvider,
} from "../../providers/provider.types.js";
import { traceContext } from "../../tracing/trace.context.js";
import { redactForInference } from "../pii/apply-pii.js";
import { PiiRedactionError } from "../pii/pii.types.js";
import { enforceTopics } from "../topics/enforce-topics.js";
import { TopicGuardError } from "../topics/topic-error.js";
import { SchemaValidationError } from "./schema-error.js";
import { buildRepairRequest } from "./repair-request.js";
import { schemaFailure, type OutputValidator } from "./validate-output.js";
import { validatedStream } from "./validated-stream.js";

export const createOutputRepair = (options: {
  request: ChatRequest;
  validator: OutputValidator;
  provider: Pick<LLMProvider, "complete" | "stream">;
  teamId: string;
  topics?: TopicPolicyStore;
  signal: AbortSignal;
}) => {
  const original = structuredClone(options.request);
  const parent = traceContext.getStore();
  let used = false;

  const run = async <T>(
    content: string,
    error: unknown,
    execute: (request: ChatRequest) => Promise<T>,
  ): Promise<T> => {
    options.signal.throwIfAborted();

    if (
      used ||
      !(error instanceof SchemaValidationError) ||
      error.code !== "schema_output_invalid" ||
      !error.feedback
    )
      throw error;

    used = true;
    schemaFailure(error);

    const started = performance.now();
    const mark = (
      status:
        | "admission"
        | "attempting"
        | "succeeded"
        | "failed"
        | "blocked"
        | "cancelled",
    ) => {
      if (parent)
        parent.repair = {
          schemaRepairVersion: "single-v1",
          schemaRepairStatus: status,
          ...(status === "admission" || status === "attempting"
            ? {}
            : {
                schemaRepairDurationMs: Math.min(
                  300000,
                  Math.max(0, performance.now() - started),
                ),
              }),
        };
    };

    mark("admission");

    try {
      const input = buildRepairRequest(original, content, error.feedback);
      const prepare = async () => {
        await enforceTopics(
          input,
          options.teamId,
          options.topics,
          options.signal,
        );
        options.signal.throwIfAborted();

        return redactForInference(input);
      };
      // Repair input guards must not overwrite the original admission's trace metadata.
      const guarded = await (parent
        ? traceContext.run({ ...parent }, prepare)
        : prepare());

      options.signal.throwIfAborted();
      mark("attempting");

      const result = await execute(guarded);

      options.signal.throwIfAborted();
      mark("succeeded");

      return result;
    } catch (failure) {
      mark(
        options.signal.aborted
          ? "cancelled"
          : failure instanceof BudgetExecutionError ||
              failure instanceof TopicGuardError ||
              failure instanceof PiiRedactionError
            ? "blocked"
            : "failed",
      );

      throw failure;
    }
  };

  const repairStream = async function* (content: string, error: unknown) {
    const chunks = await run(content, error, async (request) => {
      const result: ChatCompletionChunk[] = [];

      // No repair callback on the second validation: recursion is impossible.
      for await (const chunk of validatedStream(
        options.provider.stream(request, options.signal),
        options.validator,
        options.signal,
      ))
        result.push(chunk);

      return result;
    });

    for (const chunk of chunks) {
      options.signal.throwIfAborted();

      yield chunk;
    }
  };

  return {
    complete: async (result: ChatCompletion): Promise<ChatCompletion> => {
      try {
        await options.validator.completion(result, options.signal);

        return result;
      } catch (error) {
        return run(
          result.choices[0]?.message.content ?? "",
          error,
          async (request) => {
            const repaired = await options.provider.complete(
              request,
              options.signal,
            );

            await options.validator.completion(repaired, options.signal);

            return repaired;
          },
        );
      }
    },
    stream: (source: AsyncIterable<ChatCompletionChunk>) =>
      validatedStream(source, options.validator, options.signal, repairStream),
  };
};
