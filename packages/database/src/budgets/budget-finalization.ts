import type { PrismaClient } from "../generated/prisma/client.js";
import { BudgetError, type BudgetAmounts } from "./budget.types.js";
import { findReservation, withBudgetTeam } from "./budget.transaction.js";
import { validateAmounts } from "./budget.validation.js";

export const settleBudget = (
  db: PrismaClient,
  teamId: string,
  id: string,
  incoming: BudgetAmounts,
) => {
  const actual = { ...incoming };

  validateAmounts(actual);

  return withBudgetTeam(db, teamId, async (tx, team) => {
    const reservation = team
      ? await findReservation(tx, teamId, id)
      : undefined;

    if (!reservation) throw new BudgetError("budget_reservation_not_found");

    if (reservation.settlement) {
      if (
        reservation.settlement.tokens !== actual.tokens ||
        reservation.settlement.nanorupees !== actual.nanorupees
      )
        throw new BudgetError("budget_idempotency_conflict");

      return reservation;
    }

    if (reservation.state === "released")
      throw new BudgetError("budget_state_conflict");

    const overrun =
      actual.tokens > reservation.tokens ||
      actual.nanorupees > reservation.nanorupees;

    await tx.budgetSettlement.create({
      data: { teamId, reservationId: id, ...actual, overrun },
    });
    await tx.budgetAccount.update({
      where: {
        teamId_periodStart: { teamId, periodStart: reservation.periodStart },
      },
      data: {
        heldTokens: { decrement: reservation.tokens },
        heldNanorupees: { decrement: reservation.nanorupees },
        spentTokens: { increment: actual.tokens },
        spentNanorupees: { increment: actual.nanorupees },
      },
    });
    await tx.budgetReservation.update({
      where: { teamId_id: { teamId, id } },
      data: { state: "settled" },
    });

    return (await findReservation(tx, teamId, id))!;
  });
};

export const transitionBudgetHold = (
  db: PrismaClient,
  teamId: string,
  id: string,
  target: "released" | "uncertain",
) =>
  withBudgetTeam(db, teamId, async (tx, team) => {
    const reservation = team
      ? await findReservation(tx, teamId, id)
      : undefined;

    if (!reservation) throw new BudgetError("budget_reservation_not_found");
    if (reservation.state === target) return reservation;
    if (reservation.state !== "reserved")
      throw new BudgetError("budget_state_conflict");

    if (target === "released") {
      await tx.budgetAccount.update({
        where: {
          teamId_periodStart: { teamId, periodStart: reservation.periodStart },
        },
        data: {
          heldTokens: { decrement: reservation.tokens },
          heldNanorupees: { decrement: reservation.nanorupees },
        },
      });
    }

    await tx.budgetReservation.update({
      where: { teamId_id: { teamId, id } },
      data: { state: target },
    });

    return (await findReservation(tx, teamId, id))!;
  });
