import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { BudgetView, ReservationView } from "./budget.types.js";
import { validateBudgetId } from "./budget.validation.js";

export type BudgetTransaction = Prisma.TransactionClient;
export interface LockedTeam {
  id: string;
  active: boolean;
  period: Date;
  contestAllocation: bigint | null;
  contestExpired: boolean;
}

// Every mutation locks the same team row first, including policy changes.
export const withBudgetTeam = <T>(
  db: PrismaClient,
  teamId: string,
  run: (tx: BudgetTransaction, team: LockedTeam | undefined) => Promise<T>,
) => {
  validateBudgetId(teamId);

  return db.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<LockedTeam[]>`SELECT id, active,
      contest_allocation_nanorupees AS "contestAllocation",
      COALESCE(contest_expires_at <= now(), false) AS "contestExpired",
      date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date AS period
      FROM teams WHERE id = ${teamId}::uuid FOR UPDATE`;

      return run(tx, rows[0]);
    },
    { maxWait: 2000, timeout: 5000 },
  );
};

const remaining = (limit: bigint | null, used: bigint, held: bigint) =>
  limit === null ? null : limit > used + held ? limit - used - held : 0n;

export const readBudgetView = async (
  tx: BudgetTransaction,
  team: LockedTeam,
): Promise<BudgetView> => {
  const policy = await tx.teamBudget.findUnique({ where: { teamId: team.id } });
  const account = await tx.budgetAccount.findUnique({
    where: {
      teamId_periodStart: { teamId: team.id, periodStart: team.period },
    },
  });
  const requestedLimit = policy?.nanorupeeLimit ?? null;
  const allocation = team.contestAllocation;
  const nanorupees =
    allocation !== null &&
    (requestedLimit === null || allocation < requestedLimit)
      ? allocation
      : requestedLimit;
  const limits = {
    tokens: policy?.tokenLimit ?? null,
    nanorupees,
  };
  const spent = {
    tokens: account?.spentTokens ?? 0n,
    nanorupees: account?.spentNanorupees ?? 0n,
  };
  const held = {
    tokens: account?.heldTokens ?? 0n,
    nanorupees: account?.heldNanorupees ?? 0n,
  };

  return {
    teamId: team.id,
    periodStart: team.period,
    limits,
    spent,
    held,
    available: {
      tokens: remaining(limits.tokens, spent.tokens, held.tokens),
      nanorupees: remaining(
        limits.nanorupees,
        spent.nanorupees,
        held.nanorupees,
      ),
    },
  };
};

export const findReservation = async (
  tx: BudgetTransaction,
  teamId: string,
  id: string,
): Promise<ReservationView | undefined> => {
  validateBudgetId(id);

  const value = await tx.budgetReservation.findUnique({
    where: { teamId_id: { teamId, id } },
    include: { settlement: true },
  });

  if (!value) return undefined;

  const usage = value.settlement?.usage as
    | { inputTokens: string; cachedInputTokens: string; outputTokens: string }
    | null
    | undefined;

  return {
    teamId: value.teamId,
    id: value.id,
    tokens: value.tokens,
    nanorupees: value.nanorupees,
    periodStart: value.periodStart,
    pricingVersion: value.pricingVersion,
    pricingSnapshot: value.pricingSnapshot as Record<string, unknown>,
    state: value.state as ReservationView["state"],
    settlement: value.settlement
      ? {
          tokens: value.settlement.tokens,
          nanorupees: value.settlement.nanorupees,
          overrun: value.settlement.overrun,
          ...(usage
            ? {
                usage: {
                  inputTokens: BigInt(usage.inputTokens),
                  cachedInputTokens: BigInt(usage.cachedInputTokens),
                  outputTokens: BigInt(usage.outputTokens),
                },
              }
            : {}),
        }
      : null,
  };
};
