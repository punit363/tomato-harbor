import { AsyncLocalStorage } from "node:async_hooks";
import type { ServerResponse } from "node:http";
import type { createDatabase } from "../../packages/database/dist/index.js";

type AdmissionStage = "authenticationMs" | "rateLimitMs" | "reservationMs";

interface StreamProbe {
  received: number;
  providerStart?: number;
  firstChunk?: number;
  stages: Partial<Record<AdmissionStage, number>>;
  poolWaiting: number;
  poolCheckoutMs: number;
}

export const createStreamTiming = (
  pool: ReturnType<typeof createDatabase>["pool"],
) => {
  const timing = new AsyncLocalStorage<StreamProbe>();
  const streamTimings = new Map<
    string,
    {
      gatewayMs: number;
      providerMs: number;
      beforeProviderMs: number;
      forwardFirstChunkMs: number;
      stages: StreamProbe["stages"];
      poolWaitingAtAdmission: number;
      poolCheckoutMs: number;
    }
  >();

  const connect = pool.connect.bind(pool);
  type ConnectCallback = Parameters<typeof pool.connect>[0];

  pool.connect = ((callback?: ConnectCallback) => {
    const sample = timing.getStore();

    if (!sample || sample.providerStart !== undefined)
      return callback ? connect(callback) : connect();

    const start = performance.now();
    const checkedOut = () => {
      sample.poolCheckoutMs += performance.now() - start;
    };

    if (!callback) return connect().finally(checkedOut);

    return connect((...args) => {
      checkedOut();
      callback(...args);
    });
  }) as typeof pool.connect;

  const measure = async <T>(stage: AdmissionStage, run: () => Promise<T>) => {
    const sample = timing.getStore();

    if (!sample) return run();

    const start = performance.now();

    sample.poolWaiting = Math.max(sample.poolWaiting, pool.waitingCount);

    try {
      return await run();
    } finally {
      sample.stages[stage] = performance.now() - start;
    }
  };

  const mark = (event: "providerStart" | "firstChunk") => {
    const sample = timing.getStore();

    if (sample) sample[event] = performance.now();
  };

  const capture = (response: ServerResponse, run: () => void) => {
    const sample: StreamProbe = {
      received: performance.now(),
      stages: {},
      poolWaiting: 0,
      poolCheckoutMs: 0,
    };
    const originalWrite = response.write.bind(response);

    response.write = ((...args: Parameters<typeof response.write>) => {
      const id = response.getHeader("x-request-id");

      if (
        typeof id === "string" &&
        !streamTimings.has(id) &&
        sample.providerStart !== undefined &&
        sample.firstChunk !== undefined
      ) {
        const beforeProviderMs = sample.providerStart - sample.received;
        const forwardFirstChunkMs = performance.now() - sample.firstChunk;

        streamTimings.set(id, {
          gatewayMs: beforeProviderMs + forwardFirstChunkMs,
          providerMs: sample.firstChunk - sample.providerStart,
          beforeProviderMs,
          forwardFirstChunkMs,
          stages: sample.stages,
          poolWaitingAtAdmission: sample.poolWaiting,
          poolCheckoutMs: sample.poolCheckoutMs,
        });
      }

      return originalWrite(...args);
    }) as typeof response.write;

    timing.run(sample, run);
  };

  const take = (requestId: string) => {
    const sample = streamTimings.get(requestId);

    streamTimings.delete(requestId);

    return sample;
  };

  return { measure, mark, capture, take };
};
