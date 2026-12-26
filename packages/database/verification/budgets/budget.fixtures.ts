import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  createDatabase,
  createBudgetStore,
  BudgetError,
} from "../../src/index.js";

const url = process.env.BUDGET_COMPONENT_TEST_URL;

export const verify = url ? test : test.skip;
export const exhausted = (error: unknown) =>
  error instanceof BudgetError && error.code === "budget_exhausted";
export const conflict = (error: unknown) =>
  error instanceof BudgetError && error.code === "budget_idempotency_conflict";
export const stateConflict = (error: unknown) =>
  error instanceof BudgetError && error.code === "budget_state_conflict";
export const fixture = async () => {
  const first = createDatabase(url!);
  const second = createDatabase(url!);
  const team = await first.db.team.create({
    data: { name: "Budget component fixture" },
  });
  const other = await first.db.team.create({
    data: { name: "Other budget fixture" },
  });
  const store = createBudgetStore(first.db);
  const replica = createBudgetStore(second.db);
  const reservation = (tokens = 10n, nanorupees = 10n) => ({
    teamId: team.id,
    id: randomUUID(),
    tokens,
    nanorupees,
    pricingVersion: `pricing-v1-${"a".repeat(64)}`,
    pricingSnapshot: {
      version: `pricing-v1-${"a".repeat(64)}`,
      source: "synthetic component fixture",
    },
  });
  const cleanup = async () => {
    const teamId = { in: [team.id, other.id] };

    try {
      await first.db.budgetSettlement.deleteMany({ where: { teamId } });
      await first.db.budgetReservation.deleteMany({ where: { teamId } });
      await first.db.budgetAccount.deleteMany({ where: { teamId } });
      await first.db.teamBudget.deleteMany({ where: { teamId } });
      await first.db.team.deleteMany({ where: { id: teamId } });
    } finally {
      await first.close();
      await second.close();
    }
  };

  return { first, second, team, other, store, replica, reservation, cleanup };
};
