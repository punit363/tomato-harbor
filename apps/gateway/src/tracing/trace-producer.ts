import type { RedisCommands } from "../redis/redis.types.js";
import {
  traceEventSchema,
  type TraceEvent,
  type TraceSink,
} from "./trace.events.js";

export const createTraceProducer = (
  redis?: RedisCommands,
  options = {
    capacity: 1000,
    maxAgeMs: 30_000,
    intervalMs: 100,
    publishTimeoutMs: 600,
    stream: "tomato:stream:traces",
    maxLength: 100_000,
  },
) => {
  if (
    !Number.isInteger(options.capacity) ||
    options.capacity < 1 ||
    options.capacity > 100_000 ||
    !Number.isFinite(options.maxAgeMs) ||
    options.maxAgeMs <= 0 ||
    !Number.isFinite(options.intervalMs) ||
    options.intervalMs <= 0 ||
    !Number.isFinite(options.publishTimeoutMs) ||
    options.publishTimeoutMs <= 0 ||
    !Number.isInteger(options.maxLength) ||
    options.maxLength < 1
  )
    throw new Error("Invalid trace producer options");

  const queue: { payload: string; enqueued: number }[] = [];
  const stats = {
    accepted: 0,
    published: 0,
    invalid: 0,
    overflow: 0,
    expired: 0,
    shutdownDropped: 0,
    publishFailures: 0,
    rejectedAfterClose: 0,
  };
  let closed = false;
  let running: Promise<void> | undefined;
  const flush = (): Promise<void> => {
    if (running) return running;

    running = (async () => {
      // Bound each background turn as well as total retained memory.
      for (let index = 0; index < 50 && queue.length && !closed; index += 1) {
        const entry = queue[0]!;

        if (performance.now() - entry.enqueued >= options.maxAgeMs) {
          queue.shift();
          stats.expired += 1;
          continue;
        }

        let timeout: ReturnType<typeof setTimeout> | undefined;

        try {
          if (!redis) throw new Error("Trace transport unavailable");

          const result = await Promise.race([
            redis.send("XADD", [
              options.stream,
              "MAXLEN",
              "~",
              String(options.maxLength),
              "*",
              "event",
              entry.payload,
            ]),
            new Promise<never>((_resolve, reject) => {
              timeout = setTimeout(
                () => reject(new Error("Trace publish timeout")),
                options.publishTimeoutMs,
              );
            }),
          ]);

          if (typeof result !== "string" || !/^\d+-\d+$/.test(result))
            throw new Error("Invalid stream append result");
          if (closed) return;

          queue.shift();
          stats.published += 1;
        } catch {
          stats.publishFailures += 1;
          break;
        } finally {
          clearTimeout(timeout);
        }
      }
    })().finally(() => {
      running = undefined;
    });

    return running;
  };
  const timer = setInterval(() => {
    void flush();
  }, options.intervalMs);

  timer.unref();

  const emit: TraceSink["emit"] = (event: TraceEvent) => {
    if (closed) {
      stats.rejectedAfterClose += 1;
      return;
    }

    const parsed = traceEventSchema.safeParse(event);

    if (!parsed.success) {
      stats.invalid += 1;
      return;
    }
    if (queue.length >= options.capacity) {
      stats.overflow += 1;
      return;
    }

    queue.push({
      payload: JSON.stringify(parsed.data),
      enqueued: performance.now(),
    });
    stats.accepted += 1;
  };

  return {
    emit,
    flush,
    snapshot: () => ({
      ...stats,
      queued: queue.length,
      capacity: options.capacity,
      closed,
    }),
    close: () => {
      if (closed) return;

      closed = true;
      clearInterval(timer);
      stats.shutdownDropped += queue.length;
      queue.length = 0;
    },
  };
};

export type TraceProducer = ReturnType<typeof createTraceProducer>;
