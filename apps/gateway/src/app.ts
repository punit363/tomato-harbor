import { createOperatorRouter } from "./operator/operator.routes.js";
import type { OperatorAnalytics } from "@tomato/database";
import type { RedisCommands } from "./redis/redis.types.js";
import type { ShadowPublisher } from "./experiments/shadow-queue.js";
import { createExperimentRouter } from "./experiments/report.routes.js";
import type { ExperimentReports } from "@tomato/database";
import {
  createAdminEvaluationReadsRouter,
  createEvaluationRunsRouter,
} from "./routes/evaluation-runs.routes.js";
import type { EvaluationApiStore } from "@tomato/database";
import type { PromptTemplateStore } from "@tomato/database";
import { createPromptTemplateRouter } from "./routes/prompt-templates.routes.js";
import { promptTemplateController } from "./controllers/prompt-templates.controller.js";
import type { DirectoryStore } from "@tomato/database";
import { directoryController } from "./controllers/directory.controller.js";
import type { CacheSettingsStore } from "@tomato/database";
import type { SemanticCacheDependencies } from "./cache/semantic-cache.types.js";
import type { ExactCacheStore } from "./cache/exact-cache.types.js";
import express, { type Express } from "express";
import type {
  BudgetStore,
  ContestTeamStore,
  IdentityStore,
  ObservabilityStore,
  RoutingStore,
  TopicPolicyStore,
} from "@tomato/database";
import type { GatewayConfig } from "./config.js";
import { requestContext } from "./middleware/request-context.middleware.js";
import { createAuthenticationMiddleware } from "./middleware/authentication.middleware.js";
import {
  createErrorHandler,
  notFound,
} from "./middleware/errors.middleware.js";
import { createHealthRouter } from "./routes/health.routes.js";
import { createIdentityRouter } from "./routes/identity.routes.js";
import { createTeamsRouter } from "./routes/teams.routes.js";

import { createEvaluationRouter } from "./routes/evaluation.routes.js";
import { createChatRouter } from "./routes/chat.routes.js";
import { configuredProviders } from "./services/chat.service.js";
import type { LLMProvider } from "./providers/provider.types.js";

import {
  unavailableCircuitStore,
  type CircuitStore,
} from "./breaker/breaker.types.js";

import {
  unavailableRateLimitStore,
  type RateLimitStore,
} from "./rate-limits/rate-limit.types.js";
import { createPricingRouter } from "./routes/pricing.routes.js";

import { createRequestTraceMiddleware } from "./tracing/request-trace.middleware.js";
import { silentTraceSink, type TraceSink } from "./tracing/trace.events.js";

import { createObservabilityRouter } from "./routes/observability.routes.js";

export const buildApp = (
  config: GatewayConfig,
  store?: IdentityStore,
  providers: readonly LLMProvider[] = configuredProviders(config),
  circuits: CircuitStore = unavailableCircuitStore,
  rateLimits: RateLimitStore = unavailableRateLimitStore,
  budgets?: BudgetStore,
  traces: TraceSink & { snapshot?: () => unknown } = silentTraceSink,
  observations?: ObservabilityStore,
  routing?: RoutingStore,
  topics?: TopicPolicyStore,
  cache?: ExactCacheStore,
  semantic?: SemanticCacheDependencies,
  cacheSettings?: CacheSettingsStore,
  directory?: DirectoryStore,
  prompts?: PromptTemplateStore,
  evaluations?: EvaluationApiStore,
  contestTeams?: ContestTeamStore,
  experiments?: { shadow?: ShadowPublisher; reports?: ExperimentReports },
  operator?: { analytics?: OperatorAnalytics; redis?: RedisCommands },
): Express => {
  const app = express();

  app.disable("x-powered-by");
  app.disable("etag");

  app.use(requestContext);
  app.use(createRequestTraceMiddleware(traces));
  app.use(createHealthRouter());

  // Authentication must run before parsing protected request bodies.
  app.use("/api/admin", createAuthenticationMiddleware("admin", config, store));
  app.use("/v1", createAuthenticationMiddleware("team", config, store));
  app.use(express.json({ limit: 1_048_576 }));

  if (config.ENABLE_EVAL_HOOKS) {
    app.use(
      "/api/eval",
      createEvaluationRouter(providers, config, contestTeams),
    );
  }

  app.use(
    "/api/admin/pricing",
    createPricingRouter(config.PRICING_CONFIG_JSON),
  );
  app.use(
    "/api/admin/teams/:teamId/prompts",
    createPromptTemplateRouter(prompts),
  );
  app.post(
    "/v1/prompts/:name/render",
    promptTemplateController("render", prompts),
  );

  app.get("/api/admin/teams", directoryController("teams", directory));
  app.get(
    "/api/admin/teams/:teamId/keys",
    directoryController("keys", directory),
  );

  app.use(
    "/api/admin/teams",
    createTeamsRouter(
      store,
      budgets,
      providers,
      routing,
      topics,
      cacheSettings,
    ),
  );
  app.use("/v1", createIdentityRouter());
  app.use("/v1", createEvaluationRunsRouter(evaluations, providers));
  app.use(
    "/api/admin/teams/:teamId/evaluations",
    createAdminEvaluationReadsRouter(evaluations),
  );
  app.use(
    "/v1",
    createChatRouter(
      providers,
      config.ENABLE_EVAL_HOOKS,
      circuits,
      rateLimits,
      {
        store: budgets,
        catalog: config.PRICING_CONFIG_JSON,
        limits: config.BUDGET_MODEL_LIMITS_JSON,
      },
      routing,
      topics,
      cache,
      semantic,
      cacheSettings,
      config.TOMATO_EXPERIMENTS_JSON,
      experiments?.shadow,
    ),
  );

  app.use(
    "/api/admin/experiments",
    createExperimentRouter(
      config.TOMATO_EXPERIMENTS_JSON,
      experiments?.reports,
    ),
  );

  app.get("/api/admin/observability/producer", (_request, reply) => {
    reply
      .header("cache-control", "no-store")
      .json(traces.snapshot?.() ?? { configured: false });
  });

  app.use(
    "/api/admin/operator",
    createOperatorRouter({
      providers,
      analytics: operator?.analytics,
      redis: operator?.redis,
      observability: observations,
    }),
  );
  app.use("/api/admin", createObservabilityRouter(observations));

  app.use(notFound);
  app.use(createErrorHandler(config));

  return app;
};
