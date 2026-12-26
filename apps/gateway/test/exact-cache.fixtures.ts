import type { CacheSettingsStore } from "@tomato/database";
import type { SemanticCacheDependencies } from "../src/cache/semantic-cache.types.js";
import type {
  ExactCacheStore,
  CachedText,
} from "../src/cache/exact-cache.types.js";
import type { LLMProvider } from "../src/providers/provider.types.js";
import type {
  BudgetStore,
  RoutingStore,
  TopicPolicyStore,
} from "@tomato/database";
import type { TraceEvent } from "../src/tracing/trace.events.js";
import { chatFixture, fakeProvider } from "./chat.fixtures.js";

export const faq = {
  model: "auto",
  messages: [
    { role: "user" as const, content: "How long does a refund take?" },
  ],
};

export const memoryExactCache = () => {
  const values = new Map<string, CachedText>();
  const reads: string[] = [];
  const writes: string[] = [];
  const store: ExactCacheStore = {
    get: async (key) => {
      reads.push(key);

      return structuredClone(values.get(key) ?? null);
    },
    put: async (key, value) => {
      writes.push(key);
      values.set(key, structuredClone(value));
    },
  };

  return { store, values, reads, writes };
};

export const exactFixture = (
  options: {
    providers?: LLMProvider[];
    cache?: ExactCacheStore;
    budget?: BudgetStore;
    topics?: TopicPolicyStore;
    routing?: RoutingStore;
    teamId?: string;
    events?: TraceEvent[];
    rpm?: number;
    hooks?: boolean;
    semantic?: SemanticCacheDependencies;
    cacheSettings?: CacheSettingsStore;
  } = {},
) => {
  const cache = memoryExactCache();
  const f = chatFixture(
    options.providers ?? [fakeProvider()],
    options.hooks,
    undefined,
    undefined,
    options.rpm,
    options.budget,
    undefined,
    options.events
      ? { emit: (event) => options.events!.push(event) }
      : undefined,
    options.routing,
    options.topics,
    options.cache ?? cache.store,
    options.teamId,
    options.semantic,
    options.cacheSettings,
  );
  const ask = (payload: unknown = faq, headers: Record<string, string> = {}) =>
    f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { ...f.headers, ...headers },
      payload,
    });

  return { ...f, ask, cache };
};
