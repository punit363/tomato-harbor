import { createShadowPublisher } from "../../apps/gateway/src/experiments/shadow-queue.js";
import type { ExperimentSettings } from "../../apps/gateway/src/experiments/settings.js";
import { createTraceProducer } from "../../apps/gateway/src/tracing/trace-producer.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { createServer } from "node:http";
import {
  createBudgetStore,
  createContestTeamStore,
  createDatabase,
  createIdentityStore,
  createExperimentReports,
  createOperatorAnalytics,
  createObservabilityStore,
  createRoutingStore,
  createTopicPolicyStore,
} from "../../packages/database/dist/index.js";
import { buildApp } from "../../apps/gateway/src/app.js";
import { createRedisCircuitStore } from "../../apps/gateway/src/breaker/redis-circuit.store.js";
import { readConfig } from "../../apps/gateway/src/config.js";
import type { LLMProvider } from "../../apps/gateway/src/providers/provider.types.js";
import { createRedisRateLimitStore } from "../../apps/gateway/src/rate-limits/redis-rate-limit.store.js";
import { createGatewayRedis } from "../../apps/gateway/src/redis/redis-client.js";
import { generateKey } from "../../apps/gateway/src/services/api-keys.service.js";

const delayMs = 120;
interface StreamProbe {
  received: number;
  providerStart?: number;
  firstChunk?: number;
}

const rates = ["openai", "gemini"].map((provider) => ({
  provider,
  model: `${provider}-fixture`,
  inputUsdPerMillion: "1",
  cachedInputUsdPerMillion: "0.5",
  outputUsdPerMillion: "2",
  sourceUrl: "https://example.com/synthetic-rates",
}));
const modelLimits = rates.map(({ provider, model }) => ({
  provider,
  model,
  billingProfile: "flat_text_tokens_v1",
  maxInputTokens: 32,
  maxOutputTokens: 16,
  outputTokenParameter: "max_completion_tokens",
}));

const buildConfig = (enabled: boolean, experiments?: ExperimentSettings) =>
  readConfig({
    ENABLE_EVAL_HOOKS: String(enabled),
    EVAL_MAX_TEAMS: "6",
    EVAL_TOTAL_BUDGET_INR: "0.02",
    EVAL_DEFAULT_TEAM_BUDGET_INR: "0",
    LOG_LEVEL: "silent",
    TOMATO_EXPERIMENTS_JSON: experiments
      ? JSON.stringify(experiments)
      : undefined,
    ADMIN_API_KEY: experiments
      ? "synthetic-test-administrator-key-only"
      : undefined,
    MCP_READ_API_KEY: experiments
      ? "synthetic-operator-read-credential-only"
      : undefined,
    PRICING_CONFIG_JSON: JSON.stringify({
      label: "release-fixture",
      fx: {
        usdToInr: "80",
        asOf: "2026-12-26T00:00:00Z",
        sourceUrl: "https://example.com/synthetic-fx",
      },
      models: rates,
    }),
    BUDGET_MODEL_LIMITS_JSON: JSON.stringify(
      experiments
        ? modelLimits.map((limit) => ({ ...limit, maxOutputTokens: 64 }))
        : modelLimits,
    ),
  });

export const openFixture = async (
  databaseUrl: string,
  redisUrl: string,
  enabled = true,
  measureStreams = false,
  legacyPolicyReads = false,
  experiments?: ExperimentSettings,
) => {
  const timing = new AsyncLocalStorage<StreamProbe>();
  const streamTimings = new Map<
    string,
    { gatewayMs: number; providerMs: number }
  >();
  const config = buildConfig(enabled, experiments);
  const db = createDatabase(databaseUrl);
  const redis = createGatewayRedis(redisUrl);
  const traces = experiments ? createTraceProducer(redis) : undefined;
  const identity = createIdentityStore(db.db);
  const budget = createBudgetStore(db.db);
  const calls = { openai: 0, gemini: 0, active: 0, peak: 0 };
  const usage = { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 };
  const providers = (["openai", "gemini"] as const).map((name): LLMProvider => {
    const model = `${name}-fixture`;

    return {
      name,
      model,
      complete: async (request) => {
        calls[name] += 1;

        const issueToolCall =
          request.tools?.some(
            (tool) =>
              tool.type === "function" && tool.function.name === "lookup_order",
          ) && !request.messages.some((message) => message.role === "tool");

        return {
          id: "fixture",
          object: "chat.completion",
          created: 1,
          model,
          usage,
          choices: [
            {
              index: 0,
              message: issueToolCall
                ? {
                    role: "assistant",
                    content: null,
                    refusal: null,
                    tool_calls: [
                      {
                        id: "fixture-lookup",
                        type: "function",
                        function: {
                          name: "lookup_order",
                          arguments: '{"id":"DEMO-1001"}',
                        },
                      },
                    ],
                  }
                : { role: "assistant", content: "Fixture", refusal: null },
              finish_reason: issueToolCall ? "tool_calls" : "stop",
              logprobs: null,
            },
          ],
        };
      },
      stream: async function* (_request, signal) {
        calls[name] += 1;
        calls.active += 1;
        calls.peak = Math.max(calls.peak, calls.active);

        const chunk = {
          id: "fixture",
          object: "chat.completion.chunk" as const,
          created: 1,
          model,
        };

        try {
          const sample = timing.getStore();

          if (sample) sample.providerStart = performance.now();

          await Bun.sleep(delayMs);
          signal?.throwIfAborted();

          if (sample) sample.firstChunk = performance.now();

          yield {
            ...chunk,
            choices: [
              {
                index: 0,
                delta: { role: "assistant", content: "First" },
                finish_reason: null,
              },
            ],
          };

          await Bun.sleep(delayMs);
          signal?.throwIfAborted();
          yield {
            ...chunk,
            choices: [
              {
                index: 0,
                delta: { content: " second" },
                finish_reason: "stop",
              },
            ],
          };
          yield { ...chunk, choices: [], usage };
        } finally {
          calls.active -= 1;
        }
      },
    };
  });
  const app = buildApp(
    config,
    legacyPolicyReads
      ? { ...identity, authenticate: (digest) => identity.authenticate(digest) }
      : identity,
    providers,
    createRedisCircuitStore(redis),
    createRedisRateLimitStore(redis),
    budget,
    traces,
    experiments ? createObservabilityStore(db.db) : undefined,
    createRoutingStore(db.db),
    createTopicPolicyStore(db.db),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    createContestTeamStore(db.db),
    experiments
      ? {
          shadow: createShadowPublisher(redis),
          reports: createExperimentReports(db.db),
        }
      : undefined,
    experiments
      ? { analytics: createOperatorAnalytics(db.db), redis }
      : undefined,
  );
  const server = createServer((request, response) => {
    if (!measureStreams || !request.headers["x-tomato-fixture-timing"]) {
      app(request, response);

      return;
    }

    const sample: StreamProbe = { received: performance.now() };
    const originalWrite = response.write.bind(response);

    response.write = ((...args: Parameters<typeof response.write>) => {
      const id = response.getHeader("x-request-id");

      if (
        typeof id === "string" &&
        !streamTimings.has(id) &&
        sample.providerStart !== undefined &&
        sample.firstChunk !== undefined
      ) {
        streamTimings.set(id, {
          gatewayMs:
            sample.providerStart -
            sample.received +
            performance.now() -
            sample.firstChunk,
          providerMs: sample.firstChunk - sample.providerStart,
        });
      }

      return originalWrite(...args);
    }) as typeof response.write;

    timing.run(sample, () => app(request, response));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const port = (server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;

  return {
    origin,
    calls,
    takeTiming: (requestId: string) => {
      const sample = streamTimings.get(requestId);

      streamTimings.delete(requestId);

      return sample;
    },
    db: db.db,
    budget,
    identity,
    traces,
    adminKey: config.ADMIN_API_KEY,
    operatorKey: config.MCP_READ_API_KEY,
    request: (
      path: string,
      options: {
        key?: string;
        body?: unknown;
        method?: string;
        chaos?: string;
        timing?: boolean;
        session?: string;
      } = {},
    ) => {
      const headers: Record<string, string> = {};

      if (options.session) headers["x-tomato-session-id"] = options.session;
      if (options.timing) headers["x-tomato-fixture-timing"] = "1";
      if (options.key) headers.authorization = `Bearer ${options.key}`;
      if (options.chaos)
        headers["x-tomato-chaos"] = `fail-provider=${options.chaos}`;
      if (options.body !== undefined)
        headers["content-type"] = "application/json";

      return fetch(origin + path, {
        headers,
        method: options.method ?? (options.body === undefined ? "GET" : "POST"),
        body:
          options.body === undefined ? undefined : JSON.stringify(options.body),
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
    },
    regularKey: async (rpm = 120) => {
      const key = generateKey();
      const team = await identity.createTeam("Streaming fixture", {
        digest: key.digest,
        prefix: key.prefix,
        name: "Benchmark",
        rpm,
      });

      await budget.configure(team.teamId, {
        tokens: null,
        nanorupees: 5_000_000_000n,
      });

      return key.apiKey;
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      await traces?.flush();
      traces?.close();
      redis.close();
      await db.close();
    },
  };
};

export type GatewayFixture = Awaited<ReturnType<typeof openFixture>>;
