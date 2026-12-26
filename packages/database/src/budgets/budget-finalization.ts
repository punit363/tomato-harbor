import type { PrismaClient } from "../generated/prisma/client.js";
import { BudgetError, type BudgetActual } from "./budget.types.js";
import { findReservation, withBudgetTeam } from "./budget.transaction.js";
import { validateActual } from "./budget.validation.js";

export const settleBudget = (
  db: PrismaClient,
  teamId: string,
  id: string,
  incoming: BudgetActual,
) => {
  const actual = structuredClone(incoming);

  validateActual(actual);

  return withBudgetTeam(db, teamId, async (tx, team) => {
    const reservation = team
      ? await findReservation(tx, teamId, id)
      : undefined;

    if (!reservation) throw new BudgetError("budget_reservation_not_found");

    if (reservation.settlement) {
      if (
        reservation.settlement.tokens !== actual.tokens ||
        reservation.settlement.nanorupees !== actual.nanorupees ||
        reservation.settlement.usage?.inputTokens !==
          actual.usage?.inputTokens ||
        reservation.settlement.usage?.cachedInputTokens !==
          actual.usage?.cachedInputTokens ||
        reservation.settlement.usage?.outputTokens !==
          actual.usage?.outputTokens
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
      data: {
        teamId,
        reservationId: id,
        tokens: actual.tokens,
        nanorupees: actual.nanorupees,
        overrun,
        ...(actual.usage
          ? {
              usage: {
                inputTokens: String(actual.usage.inputTokens),
                cachedInputTokens: String(actual.usage.cachedInputTokens),
                outputTokens: String(actual.usage.outputTokens),
              },
            }
          : {}),
      },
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
