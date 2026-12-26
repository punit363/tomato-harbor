import { createHash, randomUUID } from "node:crypto";
import type { LLMProvider } from "../providers/provider.types.js";
import { emitTrace, traceContext, traceFailure } from "./trace.context.js";

export const providerWithTrace = (provider: LLMProvider): LLMProvider => {
  const modelHash = createHash("sha256").update(provider.model).digest("hex");
  const begin = () => {
    const parent = traceContext.getStore();

    if (!parent) return undefined;

    parent.sequence.value += 1;

    return {
      context: { ...parent, attemptId: randomUUID() },
      ordinal: parent.sequence.value,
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

        try {
          return await provider.complete(request, signal);
        } catch (error) {
          status = signal?.aborted ? "cancelled" : "error";
          errorCode = traceFailure(error);
          throw error;
        } finally {
          emitTrace({
            kind: "attempt",
            provider: provider.name,
            modelHash,
            ordinal: attempt.ordinal,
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

          firstChunkMs ??= performance.now() - attempt.start;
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
              ordinal: attempt.ordinal,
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
