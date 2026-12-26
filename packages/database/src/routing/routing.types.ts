import type { RoutingConfiguration } from "@tomato/contracts";

export interface RoutingView {
  teamId: string;
  revision: number;
  config: RoutingConfiguration | null;
  updatedAt: string | null;
}

export interface LatencyTarget {
  provider: "openai" | "gemini";
  modelHash: string;
}

export interface LatencyObservation extends LatencyTarget {
  samples: number;
  p50Ms: number;
}

export interface RoutingStore {
  get: (teamId: string) => Promise<RoutingView | undefined>;
  configure: (
    teamId: string,
    expectedRevision: number,
    config: RoutingConfiguration,
  ) => Promise<RoutingView | undefined>;
  latencies: (
    targets: readonly LatencyTarget[],
  ) => Promise<LatencyObservation[]>;
}

export class RoutingPolicyError extends Error {
  constructor(
    readonly code:
      "routing_revision_conflict" | "invalid_routing_configuration",
  ) {
    super(code);
    this.name = "RoutingPolicyError";
  }
}
