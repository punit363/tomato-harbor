import { safeSchemaFeedback } from "./repair-feedback.js";
import { Worker } from "node:worker_threads";
import { SchemaValidationError } from "./schema-error.js";

export interface SchemaJob {
  schema: string;
  content?: string;
}

const workerUrl = new URL(
  import.meta.url.endsWith(".ts") ? "./schema.worker.ts" : "./schema.worker.js",
  import.meta.url,
);

// Short-lived jobs do not retain caller schemas or consume a slot while an LLM runs.
export const createSchemaJobRunner = (
  options = { maxConcurrent: 4, timeoutMs: 1500 },
) => {
  let active = 0;

  return (job: SchemaJob, signal?: AbortSignal): Promise<void> => {
    signal?.throwIfAborted();

    if (active >= options.maxConcurrent)
      return Promise.reject(
        new SchemaValidationError("schema_validation_unavailable", 503),
      );

    active += 1;

    return new Promise((resolve, reject) => {
      let worker: Worker;
      let settled = false;

      const finish = async (error?: unknown) => {
        if (settled) return;

        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);

        try {
          await worker?.terminate();
        } catch {
          // Do not expose worker diagnostics or replace the original failure.
        } finally {
          active -= 1;
        }

        if (error) reject(error);
        else resolve();
      };

      const abort = () => void finish(signal?.reason ?? new Error("Cancelled"));
      const timer = setTimeout(
        () =>
          void finish(
            new SchemaValidationError(
              job.content === undefined
                ? "schema_limit"
                : "schema_output_limit",
              job.content === undefined ? 400 : 502,
            ),
          ),
        options.timeoutMs,
      );

      try {
        worker = new Worker(workerUrl, {
          workerData: job,
          stdout: true,
          stderr: true,
        });
        worker.stdout?.resume();
        worker.stderr?.resume();
        worker.once("message", (outcome: unknown) => {
          const feedback =
            outcome === "invalid_json"
              ? "invalid_json"
              : outcome &&
                  typeof outcome === "object" &&
                  "outcome" in outcome &&
                  outcome.outcome === "schema_mismatch"
                ? safeSchemaFeedback(
                    "keyword" in outcome ? outcome.keyword : undefined,
                  )
                : undefined;
          const failure =
            outcome === "ok"
              ? undefined
              : outcome === "invalid_schema"
                ? new SchemaValidationError("schema_invalid", 400)
                : outcome === "invalid_output" || feedback
                  ? new SchemaValidationError(
                      "schema_output_invalid",
                      502,
                      feedback,
                    )
                  : outcome === "limit"
                    ? new SchemaValidationError(
                        job.content === undefined
                          ? "schema_limit"
                          : "schema_output_limit",
                        job.content === undefined ? 400 : 502,
                      )
                    : new SchemaValidationError(
                        "schema_validation_unavailable",
                        503,
                      );

          void finish(failure);
        });
        worker.once(
          "error",
          () =>
            void finish(
              new SchemaValidationError("schema_validation_unavailable", 503),
            ),
        );
        worker.once(
          "exit",
          () =>
            void finish(
              new SchemaValidationError("schema_validation_unavailable", 503),
            ),
        );
        signal?.addEventListener("abort", abort, { once: true });

        if (signal?.aborted) abort();
      } catch {
        void finish(
          new SchemaValidationError("schema_validation_unavailable", 503),
        );
      }
    });
  };
};

export const runSchemaJob = createSchemaJobRunner();
