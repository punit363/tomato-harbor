import { createDatabase, createTraceStore } from "@tomato/database";
import { readWorkerConfig } from "./config.js";
import { createWorkerRedis } from "./redis/client.js";
import { createTraceStream } from "./redis/stream.js";
import { createTraceWorker, runTraceWorker } from "./worker.js";

const main = async () => {
  const config = readWorkerConfig(process.env);
  const database = createDatabase(config.DATABASE_URL);
  const redis = createWorkerRedis(config.REDIS_URL);
  const controller = new AbortController();
  let watchdog: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    if (controller.signal.aborted) return;

    controller.abort();
    watchdog = setTimeout(() => process.exit(1), 10_000);
    watchdog.unref();
  };

  database.pool.on("error", () =>
    console.error(
      JSON.stringify({ event: "trace_database_connection_failed" }),
    ),
  );
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  const worker = createTraceWorker(
    createTraceStream(redis, config.consumer),
    createTraceStore(database.db),
  );

  const report = setInterval(
    () =>
      console.info(
        JSON.stringify({
          event: "trace_worker_counters",
          ...worker.snapshot(),
        }),
      ),
    30_000,
  );

  report.unref();

  try {
    await runTraceWorker(worker, controller.signal);
  } finally {
    clearInterval(report);
    redis.close();
    await database.close();
    clearTimeout(watchdog);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
};

main().catch(() => {
  console.error(JSON.stringify({ event: "trace_worker_stopped" }));
  process.exitCode = 1;
});
