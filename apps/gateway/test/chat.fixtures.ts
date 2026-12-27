import { defaultCacheSettings } from "@tomato/contracts";
import type { CacheSettingsStore } from "@tomato/database";
import type { SemanticCacheDependencies } from "../src/cache/semantic-cache.types.js";
import type { ExactCacheStore } from "../src/cache/exact-cache.types.js";
import { emptyTopicStore } from "./topic-policy.fake.js";
import type {
  ChatCompletion,
  ChatCompletionChunk,
} from "openai/resources/chat/completions";
import type { TraceSink } from "../src/tracing/trace.events.js";
import type {
  EvaluationApiStore,
  BudgetStore,
  IdentityStore,
  RoutingStore,
  TopicPolicyStore,
} from "@tomato/database";
import type { LLMProvider } from "../src/providers/provider.types.js";
import { generateKey } from "../src/services/api-keys.service.js";
import type { RateLimitStore } from "../src/rate-limits/rate-limit.types.js";
import type { CircuitStore } from "../src/breaker/breaker.types.js";
import { buildApp } from "../src/app.js";
import { readConfig } from "../src/config.js";
import {
  liveBudgetStore,
  syntheticBudgetConfig,
} from "./live-budget.fixtures.js";
import { createHttpClient } from "./http.js";

export const chatInput = {
  model: "auto",
  messages: [{ role: "user" as const, content: "Hello" }],
};
export const completion: ChatCompletion = {
  id: "chat-fixture",
  object: "chat.completion",
  created: 1,
  model: "openai-model",
  choices: [
    {
      index: 0,
      message: { role: "assistant", content: "Hello", refusal: null },
      finish_reason: "stop",
      logprobs: null,
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
};

export const chunk: ChatCompletionChunk = {
  id: "chat-fixture",
  object: "chat.completion.chunk",
  created: 1,
  model: "openai-model",
  choices: [
    {
      index: 0,
      delta: { role: "assistant", content: "Hello" },
      finish_reason: null,
    },
  ],
};

export const fakeProvider = (
  overrides: Partial<LLMProvider> = {},
): LLMProvider => ({
  name: "openai",
  model: "openai-model",
  complete: async () => completion,
  // A generator is needed to model an incremental provider source.
  stream: async function* () {
    yield chunk;
    yield {
      ...chunk,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    };
    yield { ...chunk, choices: [], usage: completion.usage };
  },
  ...overrides,
});

export const chatFixture = (
  providers: readonly LLMProvider[] = [fakeProvider()],
  enableEvaluationHooks = false,
  circuits: CircuitStore = {
    acquire: async () => ({ epoch: "fixture", probe: "" }),
    settle: async () => undefined,
  },
  rateLimits: RateLimitStore = {
    consume: async () => ({ allowed: true, retryAfterMs: 0 }),
  },
  rpm: number | null = 60,
  budgets: BudgetStore | null = liveBudgetStore().store,
  budgetConfig: ReturnType<
    typeof syntheticBudgetConfig
  > | null = syntheticBudgetConfig(providers),
  traces?: TraceSink,
  routing: RoutingStore = {
    get: async (teamId) => ({
      teamId,
      revision: 0,
      config: null,
      updatedAt: null,
    }),
    configure: async () => {
      throw new Error("Not used");
    },
    latencies: async () => [],
  },
  topics: TopicPolicyStore = emptyTopicStore(),
  cache?: ExactCacheStore,
  teamId = "2adf1ca1-a123-4234-9123-12abcdef5678",
  semantic?: SemanticCacheDependencies,
  cacheSettings: CacheSettingsStore = {
    get: async (teamId) => ({
      teamId,
      revision: 0,
      updatedAt: null,
      ...defaultCacheSettings,
    }),
    configure: async () => {
      throw new Error("Unused");
    },
  },
  evaluations?: EvaluationApiStore,
  adminKey?: string,
) => {
  const key = generateKey();
  const unused = async (): Promise<never> => {
    throw new Error("Unexpected identity operation");
  };
  const store: IdentityStore = {
    authenticate: async (digest) =>
      digest === key.digest
        ? {
            teamId,
            keyId: "3adf1ca1-a123-4234-9123-12abcdef5678",
            rpm,
          }
        : undefined,
    createTeam: unused,
    issueKey: unused,
    revokeKey: unused,
    rotateKey: unused,
  };
  const client = createHttpClient(
    buildApp(
      readConfig({
        LOG_LEVEL: "silent",
        ADMIN_API_KEY: adminKey,
        ENABLE_EVAL_HOOKS: String(enableEvaluationHooks),
        ...(providers.length && budgetConfig
          ? {
              PRICING_CONFIG_JSON: JSON.stringify(budgetConfig.pricing),
              BUDGET_MODEL_LIMITS_JSON: JSON.stringify(budgetConfig.limits),
            }
          : {}),
      }),
      store,
      providers,
      circuits,
      rateLimits,
      budgets ?? undefined,
      traces,
      undefined,
      routing,
      topics,
      cache,
      semantic,
      cacheSettings,
      undefined,
      undefined,
      evaluations,
    ),
  );

  return {
    client,
    store,
    key: key.apiKey,
    headers: { authorization: `Bearer ${key.apiKey}` },
  };
};
