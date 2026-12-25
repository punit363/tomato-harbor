export interface CircuitPermit {
  epoch: string;
  probe: string;
}

export type CircuitOutcome = "success" | "failure" | "neutral";

export interface CircuitStore {
  acquire: (key: string) => Promise<CircuitPermit | undefined>;
  settle: (
    key: string,
    permit: CircuitPermit,
    outcome: CircuitOutcome,
  ) => Promise<void>;
}

export const unavailableCircuitStore: CircuitStore = {
  acquire: async () => {
    throw new Error("Circuit storage unavailable");
  },
  settle: async () => undefined,
};
