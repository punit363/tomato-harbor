import { createHash, randomUUID } from "node:crypto";
import type { LLMProvider } from "../providers/provider.types.js";
import { emitTrace, traceContext, traceFailure } from "./trace.context.js";

const reportedModelHash = (model: unknown) =>
  typeof model === "string"
    ? createHash("sha256").update(model).digest("hex")
    : undefined;

export const providerWithTrace = (
  provider: LLMProvider,
  attemptPurpose?: "schema_repair",
): LLMProvider => {
  const modelHash = createHash("sha256").update(provider.model).digest("hex");
  const begin = () => {
    const parent = traceContext.getStore();

    if (!parent) return undefined;

    parent.sequence.value += 1;

    const preferred = parent.routing?.().preferredProvider;

    return {
      context: {
        ...parent,
        attemptId: randomUUID(),
        ...(attemptPurpose ? { attemptPurpose } : {}),
      },
      ordinal: parent.sequence.value,
      fallback: preferred ? provider.name !== preferred : undefined,
      start: performance.now(),
    };
  };

  return {
    name: provider.name,
    model: provider.model,
    complete: async (request, signal) => {
      const attempt = begin();

      if (!attempt) return provider.complete(request, signal);

      return traceContext.run(attempt.context, async () => {
        let status: "success" | "error" | "cancelled" = "success";
        let errorCode: ReturnType<typeof traceFailure>;
        let responseModelHash: string | undefined;

        try {
          const result = await provider.complete(request, signal);

          responseModelHash = reportedModelHash(result.model);

          return result;
        } catch (error) {
          status = signal?.aborted ? "cancelled" : "error";
          errorCode = traceFailure(error);
          throw error;
        } finally {
          emitTrace({
            kind: "attempt",
            provider: provider.name,
            modelHash,
            responseModelHash,
            ordinal: attempt.ordinal,
            fallback: attempt.fallback,
            status,
            errorCode,
            durationMs: performance.now() - attempt.start,
          });
        }
      });
    },
    // Async generators are required for streamed output; run each iterator action in context.
    stream: async function* (request, signal) {
      const attempt = begin();

      if (!attempt) {
        yield* provider.stream(request, signal);
        return;
      }

      const iterator = traceContext.run(attempt.context, () =>
        provider.stream(request, signal)[Symbol.asyncIterator](),
      );
      let status: "success" | "error" | "cancelled" = "cancelled";
      let errorCode: ReturnType<typeof traceFailure>;
      let firstChunkMs: number | undefined;
      let responseModelHash: string | undefined;

      try {
        for (;;) {
          const result = await traceContext.run(attempt.context, () =>
            iterator.next(),
          );

          if (result.done) {
            status = firstChunkMs === undefined ? "error" : "success";
            if (firstChunkMs === undefined) errorCode = "provider_unavailable";

            break;
          }

          if (firstChunkMs === undefined) {
            firstChunkMs = performance.now() - attempt.start;
            responseModelHash = reportedModelHash(result.value.model);
          }

          yield result.value;
        }
      } catch (error) {
        status = signal?.aborted ? "cancelled" : "error";
        errorCode = traceFailure(error);
        throw error;
      } finally {
        try {
          await traceContext.run(attempt.context, () => iterator.return?.());
        } finally {
          traceContext.run(attempt.context, () =>
            emitTrace({
              kind: "attempt",
              provider: provider.name,
              modelHash,
              responseModelHash,
              ordinal: attempt.ordinal,
              fallback: attempt.fallback,
              status,
              errorCode,
              firstChunkMs,
              durationMs: performance.now() - attempt.start,
            }),
          );
        }
      }
    },
  };
};
