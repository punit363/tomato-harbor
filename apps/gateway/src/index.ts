import { createShadowPublisher } from "./experiments/shadow-queue.js";
import { createConfiguredEmbeddings } from "./embeddings/configured-embeddings.js";
import { startSemanticCacheCleanup } from "./cache/semantic-cache-cleanup.js";
import { createRedisExactCache } from "./cache/redis-exact-cache.store.js";
import { createServer } from "node:http";
import {
  createBudgetStore,
  createExperimentReports,
  createOperatorAnalytics,
  createContestTeamStore,
  createDatabase,
  createIdentityStore,
  createObservabilityStore,
  createRoutingStore,
  createTopicPolicyStore,
  createSemanticCacheStore,
  createCacheSettingsStore,
  createDirectoryStore,
  createPromptTemplateStore,
  createEvaluationStore,
} from "@tomato/database";
import { buildApp } from "./app.js";
import { readConfig } from "./config.js";

import { createGatewayRedis } from "./redis/redis-client.js";
import { createRedisCircuitStore } from "./breaker/redis-circuit.store.js";

import { createRedisRateLimitStore } from "./rate-limits/redis-rate-limit.store.js";

import { createTraceProducer } from "./tracing/trace-producer.js";

const main = async () => {
  const config = readConfig(process.env);
  const database = config.DATABASE_URL
    ? createDatabase(config.DATABASE_URL)
    : undefined;

  database?.pool.on("error", () =>
    console.error("Database connection failure"),
  );

  const redis = config.REDIS_URL
    ? createGatewayRedis(config.REDIS_URL)
    : undefined;

  // Isolate optional cache command timeouts from mandatory RPM/circuit admission.
  const cacheRedis = config.REDIS_URL
    ? createGatewayRedis(config.REDIS_URL)
    : undefined;

  const traceRedis = config.REDIS_URL
    ? createGatewayRedis(config.REDIS_URL)
    : undefined;
  const traces = createTraceProducer(traceRedis);
  const shadowRedis =
    config.REDIS_URL && config.TOMATO_EXPERIMENTS_JSON.shadow
      ? createGatewayRedis(config.REDIS_URL)
      : undefined;

  const embeddings = createConfiguredEmbeddings(config);
  const semanticStore = database
    ? createSemanticCacheStore(database.db)
    : undefined;
  const semantic =
    embeddings && semanticStore
      ? { embeddings, store: semanticStore }
      : undefined;
  const cleanup = semanticStore
    ? startSemanticCacheCleanup(semanticStore)
    : undefined;

  const app = buildApp(
    config,
    database ? createIdentityStore(database.db) : undefined,
    undefined,
    redis ? createRedisCircuitStore(redis) : undefined,
    redis ? createRedisRateLimitStore(redis) : undefined,
    database ? createBudgetStore(database.db) : undefined,
    traces,
    database ? createObservabilityStore(database.db) : undefined,
    database ? createRoutingStore(database.db) : undefined,
    database ? createTopicPolicyStore(database.db) : undefined,
    cacheRedis ? createRedisExactCache(cacheRedis) : undefined,
    semantic,
    database ? createCacheSettingsStore(database.db) : undefined,
    database ? createDirectoryStore(database.db) : undefined,
    database ? createPromptTemplateStore(database.db) : undefined,
    database ? createEvaluationStore(database.db) : undefined,
    database ? createContestTeamStore(database.db) : undefined,
    {
      shadow: shadowRedis ? createShadowPublisher(shadowRedis) : undefined,
      reports: database ? createExperimentReports(database.db) : undefined,
    },
    {
      analytics: database ? createOperatorAnalytics(database.db) : undefined,
      redis: traceRedis,
    },
  );
  const server = createServer({ requestTimeout: 30_000 }, app);
  let closing = false;
  const shutdown = async () => {
    if (closing) return;

    closing = true;
    const deadline = setTimeout(() => {
      server.closeAllConnections();
      process.exit(1);
    }, 10_000);

    deadline.unref();
    try {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );

      await traces.flush();
      traces.close();
      traceRedis?.close();
      shadowRedis?.close();
      redis?.close();
      cacheRedis?.close();
      cleanup?.close();
      await database?.close();
    } catch {
      process.exitCode = 1;
    } finally {
      clearTimeout(deadline);
    }
  };

  process.once("SIGINT", () => void shutdown());

  process.once("SIGTERM", () => void shutdown());

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.GATEWAY_PORT, config.GATEWAY_HOST, () => {
        server.off("error", reject);
        resolve();
      });
    });

    if (config.LOG_LEVEL !== "silent")
      console.info(
        JSON.stringify({
          event: "gateway_listening",
          port: config.GATEWAY_PORT,
        }),
      );
  } catch {
    traces.close();
    traceRedis?.close();
    shadowRedis?.close();
    redis?.close();
    cacheRedis?.close();
    cleanup?.close();
    await database?.close();
    throw new Error("Gateway could not listen on the configured address");
  }
};

main().catch((error) => {
  console.error(
    error instanceof Error ? error.message : "Gateway startup failed",
  );
  process.exitCode = 1;
});
