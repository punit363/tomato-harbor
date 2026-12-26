import type { TraceEvent } from "@tomato/contracts";

export interface ObservationWindow {
  from: Date;
  to: Date;
  teamId?: string;
}

export interface TraceSearch extends ObservationWindow {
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
  }>;
  spend: (
    input: ObservationWindow & { limit: number; afterTeamId?: string },
  ) => Promise<{
    items: (SpendTotals & { teamId: string })[];
    nextTeamId: string | null;
  }>;
}
