import type { CacheSettingsStore } from "@tomato/database";
import { emptyTopicStore } from "./topic-policy.fake.js";
import { randomUUID } from "node:crypto";
import type {
  RoutingConfiguration,
  RoutingPolicy,
  TraceEvent,
} from "@tomato/contracts";
import {
  RoutingPolicyError,
  type IdentityStore,
  type RoutingStore,
  type RoutingView,
  type TopicPolicyStore,
} from "@tomato/database";
import { buildApp } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { createHttpClient } from "./http.js";
import {
  liveBudgetStore,
  syntheticBudgetConfig,
} from "./live-budget.fixtures.js";
import { fakeProvider } from "./chat.fixtures.js";

export const routingAdmin =
  "routing-admin-synthetic-key-longer-than-32-characters";
export const policy = (
  strategy: RoutingPolicy["strategy"] = "priority",
): RoutingPolicy => ({
  strategy,
  candidates: [
    { provider: "openai", model: "openai-model", qualityScore: 0.6 },
    { provider: "gemini", model: "gemini-model", qualityScore: 0.9 },
  ],
});
export const configuration = (
  strategy: RoutingPolicy["strategy"] = "priority",
): RoutingConfiguration => ({
  schemaVersion: 1,
  defaultPolicy: policy(strategy),
  routes: [],
});
export const fakeRoutingStore = () => {
  const views = new Map<string, RoutingView>();
  const store: RoutingStore = {
    get: async (teamId) => views.get(teamId),
    configure: async (teamId, expectedRevision, config) => {
      const previous = views.get(teamId);

      if (!previous) return undefined;
      if (previous.revision !== expectedRevision)
        throw new RoutingPolicyError("routing_revision_conflict");

      const saved = {
        teamId,
        revision: previous.revision + 1,
        config: structuredClone(config),
        updatedAt: new Date().toISOString(),
      };

      views.set(teamId, saved);

      return saved;
    },
    latencies: async () => [],
  };

  return { views, store };
};

export const routingFixture = (
  configured = [
    fakeProvider(),
    fakeProvider({ name: "gemini", model: "gemini-model" }),
  ],
  provided?: RoutingStore,
  topicPolicies: TopicPolicyStore = emptyTopicStore(),
  cacheSettings?: CacheSettingsStore,
) => {
  const fake = fakeRoutingStore();
  const teamA = randomUUID();
  const teamB = randomUUID();
  const keys = {
    [teamA]: `tm_${"a".repeat(43)}`,
    [teamB]: `tm_${"b".repeat(43)}`,
  };
  const events: TraceEvent[] = [];
  const budget = liveBudgetStore();
  const prices = syntheticBudgetConfig(configured);
  const unused = async (): Promise<never> => {
    throw new Error("Not used");
  };
  const identity: IdentityStore = {
    authenticate: async (digest) => {
      const { createHash } = await import("node:crypto");
      const teamId = [teamA, teamB].find(
        (team) =>
          createHash("sha256").update(keys[team]!).digest("hex") === digest,
      );

      return teamId ? { teamId, keyId: teamId, rpm: 60 } : undefined;
    },
    createTeam: unused,
    issueKey: unused,
    revokeKey: unused,
    rotateKey: unused,
  };

  fake.views.set(teamA, {
    teamId: teamA,
    revision: 0,
    config: null,
    updatedAt: null,
  });
  fake.views.set(teamB, {
    teamId: teamB,
    revision: 0,
    config: null,
    updatedAt: null,
  });
  prices.pricing.models[0]!.inputUsdPerMillion = "2";
  prices.pricing.models[0]!.cachedInputUsdPerMillion = "1";
  prices.pricing.models[0]!.outputUsdPerMillion = "4";

  const client = createHttpClient(
    buildApp(
      readConfig({
        LOG_LEVEL: "silent",
        ADMIN_API_KEY: routingAdmin,
        ENABLE_EVAL_HOOKS: "true",
        PRICING_CONFIG_JSON: JSON.stringify(prices.pricing),
        BUDGET_MODEL_LIMITS_JSON: JSON.stringify(prices.limits),
      }),
      identity,
      configured,
      {
        acquire: async () => ({ epoch: "fixture", probe: "" }),
        settle: async () => undefined,
      },
      { consume: async () => ({ allowed: true, retryAfterMs: 0 }) },
      budget.store,
      { emit: (event) => events.push(event) },
      undefined,
      provided ?? fake.store,
      topicPolicies,
      undefined,
      undefined,
      cacheSettings,
    ),
  );
  const admin = (team: string, method = "GET", payload?: unknown) =>
    client.request({
      url: `/api/admin/teams/${team}/routing`,
      method,
      headers: { authorization: `Bearer ${routingAdmin}` },
      payload,
    });
  const chat = (
    team: string,
    model = "auto",
    route?: string,
    stream = false,
    chaos?: string,
  ) =>
    client.request({
      url: "/v1/chat/completions",
      method: "POST",
      headers: {
        authorization: `Bearer ${keys[team]}`,
        ...(route !== undefined ? { "x-tomato-route": route } : {}),
        ...(chaos ? { "x-tomato-chaos": chaos } : {}),
      },
      payload: {
        model,
        messages: [{ role: "user", content: "Hello" }],
        stream,
      },
    });

  return {
    ...fake,
    client,
    teamA,
    teamB,
    keys,
    admin,
    chat,
    events,
    budget,
    prices,
  };
};
