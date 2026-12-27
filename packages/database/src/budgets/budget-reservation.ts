import type { PrismaClient, Prisma } from "../generated/prisma/client.js";
import { BudgetError, type ReservationInput } from "./budget.types.js";
import { reservationFingerprint } from "./budget.validation.js";
import {
  findReservation,
  readBudgetView,
  withBudgetTeam,
} from "./budget.transaction.js";

export const reserveBudget = (db: PrismaClient, incoming: ReservationInput) => {
  const input = structuredClone(incoming);
  const fingerprint = reservationFingerprint(input);

  return withBudgetTeam(db, input.teamId, async (tx, team) => {
    if (!team?.active || team.contestExpired)
      throw new BudgetError("budget_team_unavailable");

    const existing = await tx.budgetReservation.findUnique({
      where: { teamId_id: { teamId: input.teamId, id: input.id } },
    });

    if (existing) {
      if (existing.fingerprint !== fingerprint)
        throw new BudgetError("budget_idempotency_conflict");

      return (await findReservation(tx, team.id, input.id))!;
    }

    const view = await readBudgetView(tx, team);

    if (
      view.available.tokens === 0n ||
      view.available.nanorupees === 0n ||
      (view.available.tokens !== null &&
        input.tokens > view.available.tokens) ||
      (view.available.nanorupees !== null &&
        input.nanorupees > view.available.nanorupees)
    ) {
      throw new BudgetError("budget_exhausted");
    }

    await tx.budgetAccount.upsert({
      where: {
        teamId_periodStart: { teamId: team.id, periodStart: team.period },
      },
      create: {
        teamId: team.id,
        periodStart: team.period,
        heldTokens: input.tokens,
        heldNanorupees: input.nanorupees,
      },
      update: {
        heldTokens: { increment: input.tokens },
        heldNanorupees: { increment: input.nanorupees },
      },
    });
    await tx.budgetReservation.create({
      data: {
        teamId: team.id,
        id: input.id,
        periodStart: team.period,
        tokens: input.tokens,
        nanorupees: input.nanorupees,
        fingerprint,
        pricingVersion: input.pricingVersion,
        pricingSnapshot: input.pricingSnapshot as Prisma.InputJsonObject,
      },
    });

    return (await findReservation(tx, team.id, input.id))!;
  });
};
