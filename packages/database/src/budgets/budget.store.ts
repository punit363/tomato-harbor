import type { PrismaClient } from "../generated/prisma/client.js";
import type { BudgetStore } from "./budget.types.js";
import { validateLimits } from "./budget.validation.js";
import {
  findReservation,
  readBudgetView,
  withBudgetTeam,
} from "./budget.transaction.js";
import { reserveBudget } from "./budget-reservation.js";
import { settleBudget, transitionBudgetHold } from "./budget-finalization.js";

export const createBudgetStore = (db: PrismaClient): BudgetStore => ({
  get: (teamId) =>
    withBudgetTeam(db, teamId, async (tx, team) =>
      team ? readBudgetView(tx, team) : undefined,
    ),
  configure: (teamId, limits) => {
    validateLimits(limits);

    const data = {
      tokenLimit: limits.tokens,
      nanorupeeLimit: limits.nanorupees,
    };

    return withBudgetTeam(db, teamId, async (tx, team) => {
      if (!team?.active) return undefined;

      await tx.teamBudget.upsert({
        where: { teamId },
        create: { teamId, ...data },
        update: data,
      });

      return readBudgetView(tx, team);
    });
  },
  reserve: (input) => reserveBudget(db, input),
  find: (teamId, id) =>
    withBudgetTeam(db, teamId, async (tx, team) =>
      team ? findReservation(tx, teamId, id) : undefined,
    ),
  settle: (teamId, id, actual) => settleBudget(db, teamId, id, actual),
  release: (teamId, id) => transitionBudgetHold(db, teamId, id, "released"),
  markUncertain: (teamId, id) =>
    transitionBudgetHold(db, teamId, id, "uncertain"),
});
