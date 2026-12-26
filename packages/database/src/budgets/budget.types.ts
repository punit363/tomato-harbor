export interface BudgetLimits {
  tokens: bigint | null;
  nanorupees: bigint | null;
}

export interface BudgetAmounts {
  tokens: bigint;
  nanorupees: bigint;
}

export interface BudgetActual extends BudgetAmounts {
  usage?: {
    inputTokens: bigint;
    cachedInputTokens: bigint;
    outputTokens: bigint;
  };
}

export interface BudgetView {
  teamId: string;
  periodStart: Date;
  limits: BudgetLimits;
  spent: BudgetAmounts;
  held: BudgetAmounts;
  available: BudgetLimits;
}

export interface ReservationInput extends BudgetAmounts {
  teamId: string;
  id: string;
  pricingVersion: string;
  pricingSnapshot: Record<string, unknown>;
}

export interface ReservationView extends ReservationInput {
  periodStart: Date;
  state: "reserved" | "uncertain" | "settled" | "released";
  settlement: (BudgetActual & { overrun: boolean }) | null;
}

export interface BudgetStore {
  get: (teamId: string) => Promise<BudgetView | undefined>;
  configure: (
    teamId: string,
    limits: BudgetLimits,
  ) => Promise<BudgetView | undefined>;
  reserve: (input: ReservationInput) => Promise<ReservationView>;
  find: (teamId: string, id: string) => Promise<ReservationView | undefined>;
  settle: (
    teamId: string,
    id: string,
    actual: BudgetActual,
  ) => Promise<ReservationView>;
  release: (teamId: string, id: string) => Promise<ReservationView>;
  markUncertain: (teamId: string, id: string) => Promise<ReservationView>;
}

export class BudgetError extends Error {
  constructor(
    readonly code:
      | "invalid_budget"
      | "budget_exhausted"
      | "budget_team_unavailable"
      | "budget_reservation_not_found"
      | "budget_idempotency_conflict"
      | "budget_state_conflict",
  ) {
    super(code);
    this.name = "BudgetError";
  }
}
