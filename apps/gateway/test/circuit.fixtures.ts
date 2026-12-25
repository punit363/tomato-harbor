import type {
  CircuitOutcome,
  CircuitPermit,
  CircuitStore,
} from "../src/breaker/breaker.types.js";

export const circuitFixture = (
  permit: CircuitPermit | undefined = { epoch: "one", probe: "" },
) => {
  const outcomes: CircuitOutcome[] = [];
  const keys: string[] = [];
  const store: CircuitStore = {
    acquire: async (key) => {
      keys.push(key);
      return permit;
    },
    settle: async (_key, _permit, outcome) => {
      outcomes.push(outcome);
    },
  };

  return { store, outcomes, keys };
};
