import { setTimeout as sleep } from "node:timers/promises";
import type { TraceStore } from "@tomato/database";
import type { TraceStream, StreamMessage } from "./redis/stream.js";
import { persistTraceMessage } from "./process-message.js";

export const createTraceWorker = (
  stream: TraceStream,
  store: TraceStore,
  name = "tomato:stream:traces",
) => {
  const stats = {
    inserted: 0,
    duplicates: 0,
    rejected: 0,
    acknowledged: 0,
    failures: 0,
    trimmedPending: 0,
  };
  let initialized = false;
  let cursor = "0-0";

  const process = async (message: StreamMessage) => {
    const result = await persistTraceMessage(message, store, name);

    if (result === "inserted") stats.inserted += 1;

    if (result === "duplicate") stats.duplicates += 1;

    if (result === "rejected") stats.rejected += 1;

    await stream.acknowledge(message.id);
    stats.acknowledged += 1;
  };

  return {
    snapshot: () => ({ ...stats }),
    tick: async (signal?: AbortSignal) => {
      if (!initialized) {
        await stream.initialize();
        initialized = true;
      }

      const recovered = await stream.reclaim(cursor);

      cursor = recovered.cursor;
      stats.trimmedPending += recovered.deleted;

      for (const message of recovered.messages) {
        if (signal?.aborted) return;

        await process(message);
      }

      if (signal?.aborted) return;

      for (const message of await stream.read()) {
        if (signal?.aborted) return;

        await process(message);
      }
    },
    failed: () => {
      initialized = false;
      stats.failures += 1;
    },
  };
};

export const runTraceWorker = async (
  worker: ReturnType<typeof createTraceWorker>,
  signal: AbortSignal,
) => {
  while (!signal.aborted) {
    let delay = 200;

    try {
      await worker.tick(signal);
    } catch {
      worker.failed();
      delay = 1000;
      console.error(JSON.stringify({ event: "trace_worker_cycle_failed" }));
    }

    if (!signal.aborted)
      await sleep(delay, undefined, { signal }).catch(() => undefined);
  }
};
