import type { BudgetStore, BudgetView, IdentityStore } from "@tomato/database";
import { readConfig } from "../src/config.js";
import { buildApp } from "../src/app.js";
import { createHttpClient } from "./http.js";

export const budgetTeamId = "2adf1ca1-a123-4234-9123-12abcdef5678";
export const budgetAdmin = "budget-admin-synthetic-at-least-32-characters";
export const budgetView = (): BudgetView => ({
  teamId: budgetTeamId,
  periodStart: new Date("2026-12-01T00:00:00Z"),
  limits: { tokens: 1000n, nanorupees: 5000000000000n },
  spent: { tokens: 100n, nanorupees: 1000000000n },
  held: { tokens: 200n, nanorupees: 2000000000n },
  available: { tokens: 700n, nanorupees: 4997000000000n },
});
export const fakeBudgetStore = (
  overrides: Partial<BudgetStore> = {},
): BudgetStore => {
  const unexpected = async (): Promise<never> => {
    throw new Error("Unexpected budget operation");
  };

  return {
    get: async () => budgetView(),
    configure: async () => budgetView(),
    find: unexpected,
    reserve: unexpected,
    settle: unexpected,
    release: unexpected,
    markUncertain: unexpected,
    ...overrides,
  };
};

export const budgetsFixture = (budgets?: BudgetStore) => {
  const unused = async (): Promise<never> => {
    throw new Error("Unexpected identity operation");
  };
  const identity: IdentityStore = {
    authenticate: unused,
    createTeam: unused,
    issueKey: unused,
    revokeKey: unused,
    rotateKey: unused,
  };

  return {
    client: createHttpClient(
      buildApp(
        readConfig({ LOG_LEVEL: "silent", ADMIN_API_KEY: budgetAdmin }),
        identity,
        [],
        undefined,
        undefined,
        budgets,
      ),
    ),
    headers: { authorization: `Bearer ${budgetAdmin}` },
    url: `/api/admin/teams/${budgetTeamId}/budget`,
  };
};
