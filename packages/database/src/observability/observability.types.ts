import type { TraceEvent } from "@tomato/contracts";

export interface ObservationWindow {
  from: Date;
  to: Date;
  teamId?: string;
}

export interface TraceSearch extends ObservationWindow {
  sessionId?: string;
  limit: number;
  status?: "success" | "error" | "cancelled";
  provider?: "openai" | "gemini";
  before?: { occurredAt: string; eventId: string };
}

export interface TrafficSummary {
  requests: string;
  successes: string;
  errors: string;
  cancellations: string;
  latencySamples: string;
  errorRate: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  fallbackAttempts?: string;
  routingSamples?: string;
  fallbackRate?: number | null;
}

export interface SpendTotals {
  settlements: string;
  tokens: string;
  nanorupees: string;
}

export interface ObservabilityStore {
  search: (input: TraceSearch) => Promise<{
    items: TraceEvent[];
    next: TraceSearch["before"] | null;
  }>;
  timeline: (requestId: string) => Promise<{
    events: TraceEvent[];
    truncated: boolean;
    terminalObserved: boolean;
  } | null>;
  summary: (input: ObservationWindow) => Promise<{
    traffic: TrafficSummary;
    confirmedSpend: SpendTotals;
    cache?: { stages: CacheStageMetrics[]; totals: CacheTotals };
  }>;
  spend: (
    input: ObservationWindow & { limit: number; afterTeamId?: string },
  ) => Promise<{
    items: (SpendTotals & { teamId: string })[];
    nextTeamId: string | null;
  }>;
}

export interface CacheStageMetrics {
  stage: "exact" | "semantic";
  observed: string;
  hits: string;
  misses: string;
  bypasses: string;
  unavailable: string;
  hitRate: number | null;
}
export interface CacheTotals {
  latencySamples: string;
  p50LookupMs: number | null;
  p95LookupMs: number | null;
  estimatedHitSamples: string;
  estimatedGrossOutputNanorupees: string | null;
  embeddingAttempts: string;
}
