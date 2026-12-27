import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import type { EvaluationStore } from "@tomato/database";
import type { EvaluationStream } from "./redis/stream.js";
import { runEvaluation } from "./run-evaluation.js";

type WorkerStore = Pick<EvaluationStore, "dispatchable" | "notified"> &
  Parameters<typeof runEvaluation>[1];

export const createEvaluationWorker = (
  store: WorkerStore,
  stream: EvaluationStream,
  config: { origin: string; concurrency: number; requestIntervalMs?: number },
  run = runEvaluation,
) => {
  let initialized = false;
  let cursor = "0-0";

  return {
    tick: async (signal: AbortSignal) => {
      if (!initialized) {
        await stream.initialize();
        initialized = true;
      }

      for (const job of await store.dispatchable()) {
        signal.throwIfAborted();
        await stream.enqueue(job.id);
        await store.notified(job.id);
      }

      const recovered = await stream.reclaim(cursor);

      cursor = recovered.cursor;

      const items = recovered.messages.length
        ? recovered.messages
        : await stream.read();

      for (const message of items) {
        signal.throwIfAborted();

        const parsed =
          message.fields.length === 2 && message.fields[0] === "runId"
            ? z.uuid().safeParse(message.fields[1])
            : undefined;

        if (parsed?.success) await run(parsed.data, store, config, signal);

        await stream.acknowledge(message.id);
      }
    },

    reset: () => {
      initialized = false;
    },
  };
};

export const startEvaluationWorker = async (
  worker: ReturnType<typeof createEvaluationWorker>,
  signal: AbortSignal,
) => {
  while (!signal.aborted) {
    try {
      await worker.tick(signal);
    } catch {
      worker.reset();

      if (!signal.aborted)
        console.error(
          JSON.stringify({ event: "evaluation_worker_cycle_failed" }),
        );
    }

    if (!signal.aborted)
      await sleep(1000, undefined, { signal }).catch(() => undefined);
  }
};
