import { Prisma, type PrismaClient } from "./generated/prisma/client.js";
import type { ObservationWindow } from "./observability/observability.types.js";

export const createOperatorAnalytics = (db: PrismaClient) => {
  const read = <T>(query: Prisma.Sql) =>
    db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '3000ms'`;

        return tx.$queryRaw<T[]>(query);
      },
      { maxWait: 1500, timeout: 4000 },
    );

  return {
    topTeams: (window: ObservationWindow) =>
      read<{
        teamId: string;
        name: string;
        confirmedNanorupees: string;
        tokens: string;
      }>(Prisma.sql`
      SELECT s.team_id::text AS "teamId", t.name,
        SUM(s.nanorupees)::text AS "confirmedNanorupees", SUM(s.tokens)::text AS tokens
      FROM budget_settlements s JOIN teams t ON t.id = s.team_id
      WHERE s.created_at >= ${window.from} AND s.created_at < ${window.to}
        ${window.teamId ? Prisma.sql`AND s.team_id = ${window.teamId}::uuid` : Prisma.empty}
      GROUP BY s.team_id, t.name ORDER BY SUM(s.nanorupees) DESC, s.team_id LIMIT 20`),

    expensive: (window: ObservationWindow) =>
      read<{
        requestId: string;
        teamId: string;
        confirmedNanorupees: string;
      }>(Prisma.sql`
      WITH settled AS (
        SELECT DISTINCT ON (request_id, event->>'reservationId')
          request_id, team_id, (event->>'totalNanorupees')::numeric AS amount
        FROM trace_records
        WHERE kind = 'budget' AND occurred_at >= ${window.from} AND occurred_at < ${window.to}
          AND event->>'status' = 'settled' AND team_id IS NOT NULL
          AND event->>'reservationId' IS NOT NULL
          AND event->>'totalNanorupees' ~ '^[0-9]{1,30}$'
          ${window.teamId ? Prisma.sql`AND team_id = ${window.teamId}` : Prisma.empty}
        ORDER BY request_id, event->>'reservationId', occurred_at DESC, event_id DESC
      )
      SELECT request_id::text AS "requestId", team_id AS "teamId",
        SUM(amount)::text AS "confirmedNanorupees"
      FROM settled GROUP BY request_id, team_id
      ORDER BY SUM(amount) DESC, request_id LIMIT 20`),

    budgets: (teamId?: string) =>
      read<{
        teamId: string;
        name: string;
        limitInrNanorupees: string | null;
        spentInrNanorupees: string;
        heldInrNanorupees: string;
        limitTokens: string | null;
        spentTokens: string;
        heldTokens: string;
        utilization: number | null;
      }>(Prisma.sql`
      WITH balances AS (
        SELECT t.id AS "teamId", t.name,
          LEAST(p.nanorupee_limit, t.contest_allocation_nanorupees) AS limit_inr,
          COALESCE(a.spent_nanorupees, 0) AS spent_inr, COALESCE(a.held_nanorupees, 0) AS held_inr,
          p.token_limit,
          COALESCE(a.spent_tokens, 0) AS spent_tokens, COALESCE(a.held_tokens, 0) AS held_tokens
        FROM teams t LEFT JOIN team_budgets p ON p.team_id = t.id
        LEFT JOIN budget_accounts a ON a.team_id = t.id
          AND a.period_start = date_trunc('month', now() AT TIME ZONE 'UTC')::date
        WHERE t.active AND (t.contest_expires_at IS NULL OR t.contest_expires_at > now())
          ${teamId ? Prisma.sql`AND t.id = ${teamId}::uuid` : Prisma.empty}
      )
      SELECT "teamId"::text, name, limit_inr::text AS "limitInrNanorupees",
        spent_inr::text AS "spentInrNanorupees", held_inr::text AS "heldInrNanorupees",
        token_limit::text AS "limitTokens", spent_tokens::text AS "spentTokens",
        held_tokens::text AS "heldTokens",
        GREATEST(
          CASE WHEN limit_inr = 0 THEN 1 ELSE (spent_inr::numeric + held_inr) / NULLIF(limit_inr, 0) END,
          CASE WHEN token_limit = 0 THEN 1 ELSE (spent_tokens::numeric + held_tokens) / NULLIF(token_limit, 0) END
        )::double precision AS utilization
      FROM balances ORDER BY utilization DESC NULLS LAST, "teamId" LIMIT 20`),
  };
};

export type OperatorAnalytics = ReturnType<typeof createOperatorAnalytics>;
