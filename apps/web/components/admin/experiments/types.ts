export type Provider = "openai" | "gemini";
export type Mode = "ab" | "shadow";

export interface Directory {
  ab: { id: string; a: Provider; b: Provider; variantBPercent: number } | null;
  shadow: {
    id: string;
    provider: Provider;
    model: string;
    samplePercent: number;
  } | null;
}

export interface Variant {
  variant: "a" | "b";
  assignedProvider: Provider;
  servingOpenai: string;
  servingGemini: string;
  unserved: string;
  requests: string;
  successes: string;
  errors: string;
  cancellations: string;
  fallbacks: string;
  schemaValid: string;
  schemaFailures: string;
  p50Ms: number | null;
  p95Ms: number | null;
  confirmedNanorupees: string;
  successRate: number;
  fallbackRate: number;
}

export interface Comparison {
  requestId: string;
  intent: string;
  primaryProvider: Provider;
  candidateProvider: Provider;
  primaryMs: number;
  candidateMs: number | null;
  primaryValid: boolean;
  candidateValid: boolean | null;
  validityAgreement: boolean | null;
  primaryConfirmedNanorupees: string | null;
  candidateNanorupees: string | null;
  status: string;
  createdAt: string;
}

type Window = { from: string; to: string };

export type ExperimentReport =
  | {
      mode: "ab";
      window: Window;
      items: Variant[];
      refundResolutionRate: number | null;
    }
  | { mode: "shadow"; window: Window; items: Comparison[]; truncated: boolean };
