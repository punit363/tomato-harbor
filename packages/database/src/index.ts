import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";
export type { Team, ApiKey } from "./generated/prisma/client.js";

export function createDatabase(connectionString: string) {
  try {
    const url = new URL(connectionString);

    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname)
      throw new Error();
  } catch {
    throw new Error("DATABASE_URL must be a PostgreSQL connection URL");
  }

  const pool = new Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 5_000,
  });
  const db = new PrismaClient({ adapter: new PrismaPg(pool) });

  return {
    db,
    pool,
    close: async () => {
      await db.$disconnect();
      await pool.end();
    },
  };
}

export {
  createIdentityStore,
  type IdentityStore,
  type Identity,
  type KeyMaterial,
} from "./identity.js";

export {
  createContestTeamStore,
  type ContestTeamStore,
} from "./contest-teams.js";

export { createBudgetStore } from "./budgets/budget.store.js";
export {
  BudgetError,
  type BudgetStore,
  type BudgetLimits,
  type BudgetAmounts,
  type BudgetActual,
  type BudgetView,
  type ReservationInput,
  type ReservationView,
} from "./budgets/budget.types.js";

export {
  createTraceStore,
  type TraceStore,
  type TraceRejectionInput,
  type TraceRejectionReason,
} from "./traces.js";

export { createObservabilityStore } from "./observability/observability.store.js";
export type {
  ObservabilityStore,
  ObservationWindow,
  TraceSearch,
} from "./observability/observability.types.js";

export { createRoutingStore } from "./routing/routing.store.js";
export {
  RoutingPolicyError,
  type RoutingStore,
  type RoutingView,
  type LatencyTarget,
  type LatencyObservation,
} from "./routing/routing.types.js";

export { createTopicPolicyStore } from "./topics/topic-policy.store.js";
export {
  TopicPolicyError,
  type TopicPolicyStore,
  type TopicPolicyView,
} from "./topics/topic-policy.types.js";

export { createVectorStore } from "./vectors/vector.store.js";
export {
  VectorStoreError,
  type VectorStore,
  type VectorScope,
  type VectorKey,
  type VectorInput,
  type VectorSearch,
  type VectorCandidate,
  type VectorMatch,
} from "./vectors/vector.types.js";

export { createSemanticCacheStore } from "./semantic-cache/semantic-cache.store.js";
export type { SemanticCacheStore } from "./semantic-cache/semantic-cache.types.js";

export { createCacheSettingsStore } from "./cache-settings/cache-settings.store.js";
export {
  CacheSettingsError,
  type CacheSettingsStore,
} from "./cache-settings/cache-settings.types.js";

export { createDirectoryStore, type DirectoryStore } from "./directory.js";

export {
  createPromptTemplateStore,
  type PromptTemplateStore,
  type StoredPrompt,
  type StoredPromptVersion,
} from "./prompts/prompt-template.store.js";

export type {
  StoredPromptProduction,
  PromptProductionOperations,
} from "./prompts/prompt-production.store.js";

export {
  createEvaluationStore,
  type EvaluationStore,
  type EvaluationApiStore,
  type EvaluationClaim,
  type EvaluationWorkCase,
} from "./evaluations/evaluation.store.js";

export { getMockOrderForCustomer } from "./mock-orders/mock-order.store.js";

export {
  createMockRefundActions,
  type MockRefundActions,
  type OwnedMockOrder,
} from "./mock-orders/mock-refund-actions.js";

export {
  createExperimentReports,
  type ExperimentReports,
} from "./experiment-reports.js";

export {
  createOperatorAnalytics,
  type OperatorAnalytics,
} from "./operator-analytics.js";
