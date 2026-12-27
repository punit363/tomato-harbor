import { createDatabase, createEvaluationStore } from "@tomato/database";
import { readEvaluationConfig } from "./config.js";
import { createEvaluationRedis } from "./redis/client.js";
import { createEvaluationStream } from "./redis/stream.js";
import { createEvaluationWorker, startEvaluationWorker } from "./worker.js";

const main = async () => {
  const config = readEvaluationConfig(process.env);
  const database = createDatabase(config.DATABASE_URL);
  const redis = createEvaluationRedis(config.REDIS_URL);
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
      JSON.stringify({ event: "evaluation_database_connection_failed" }),
    ),
  );
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  try {
    await startEvaluationWorker(
      createEvaluationWorker(
        createEvaluationStore(database.db),
        createEvaluationStream(redis, config.consumer),
        {
          origin: config.EVAL_GATEWAY_ORIGIN,
          concurrency: config.EVAL_CONCURRENCY,
          requestIntervalMs: config.EVAL_REQUEST_INTERVAL_MS,
        },
      ),
      controller.signal,
    );
  } finally {
    redis.close();
    await database.close();
    clearTimeout(watchdog);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
};

main().catch(() => {
  console.error(JSON.stringify({ event: "evaluation_worker_stopped" }));
  process.exitCode = 1;
});
