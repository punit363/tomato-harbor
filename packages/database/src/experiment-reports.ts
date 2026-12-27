import { Prisma } from "./generated/prisma/client.js";
import type { PrismaClient } from "./generated/prisma/client.js";

interface Scope {
  teamId: string;
  experimentId: string;
  from: Date;
  to: Date;
}

interface VariantReport {
  variant: string;
  assignedProvider: string;
  servingOpenai: string;
  servingGemini: string;
  unserved: string;
  requests: string;
  successes: string;
  errors: string;
  cancellations: string;
  fallbacks: string;
  schemaValid: string;
  schemaFailures: string;
  p50Ms: number | null;
  p95Ms: number | null;
  confirmedNanorupees: string;
}

export const createExperimentReports = (db: PrismaClient) => ({
  ab: (input: Scope) =>
    db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '3000ms'`;

        return tx.$queryRaw<VariantReport[]>`
      WITH requests AS (
        SELECT DISTINCT ON (request_id) request_id, event
        FROM trace_records
        WHERE team_id = ${input.teamId}
          AND kind = 'request' AND event->>'experimentId' = ${input.experimentId}
          AND occurred_at >= ${input.from} AND occurred_at < ${input.to}
          AND event->>'experimentVariant' IN ('a', 'b')
        ORDER BY request_id, occurred_at DESC, event_id DESC
      ), costs AS (
        SELECT b.request_id, SUM((b.event->>'totalNanorupees')::numeric) AS total
        FROM (
          SELECT DISTINCT ON (record.request_id, record.event->>'reservationId')
            record.request_id, record.event
          FROM trace_records record
          JOIN requests USING (request_id)
          WHERE record.team_id = ${input.teamId}
            AND record.kind = 'budget' AND record.event->>'status' = 'settled'
            AND record.event->>'reservationId' IS NOT NULL
            AND record.event->>'totalNanorupees' ~ '^[0-9]{1,30}$'
          ORDER BY record.request_id, record.event->>'reservationId', record.occurred_at DESC
        ) b
        GROUP BY b.request_id
      )
      SELECT event->>'experimentVariant' AS variant, event->>'assignedProvider' AS "assignedProvider",
        COUNT(*)::text AS requests,
        COUNT(*) FILTER (WHERE event->>'status' = 'success')::text AS successes,
        COUNT(*) FILTER (WHERE event->>'status' = 'error')::text AS errors,
        COUNT(*) FILTER (WHERE event->>'status' = 'cancelled')::text AS cancellations,
        COUNT(*) FILTER (WHERE event->>'provider' = 'openai')::text AS "servingOpenai",
        COUNT(*) FILTER (WHERE event->>'provider' = 'gemini')::text AS "servingGemini",
        COUNT(*) FILTER (WHERE event->>'provider' IS NULL)::text AS unserved,
        COUNT(*) FILTER (WHERE event->'fallback' = 'true'::jsonb)::text AS fallbacks,
        COUNT(*) FILTER (WHERE event->>'schemaValidation' = 'valid')::text AS "schemaValid",
        COUNT(*) FILTER (WHERE event->>'schemaValidation' IN ('invalid_output', 'limit', 'unavailable', 'invalid_schema'))::text AS "schemaFailures",
        percentile_cont(0.5) WITHIN GROUP (ORDER BY (event->>'durationMs')::double precision) AS "p50Ms",
        percentile_cont(0.95) WITHIN GROUP (ORDER BY (event->>'durationMs')::double precision) AS "p95Ms",
        COALESCE(SUM(costs.total), 0)::text AS "confirmedNanorupees"
      FROM requests LEFT JOIN costs USING (request_id)
      GROUP BY 1, 2 ORDER BY 1, 2`;
      },
      { maxWait: 1500, timeout: 4000 },
    ),

  shadow: async (input: Scope, limit: number) => {
    const rows = await db.shadowComparison.findMany({
      where: {
        teamId: input.teamId,
        experimentId: input.experimentId,
        createdAt: { gte: input.from, lt: input.to },
      },
      orderBy: [{ createdAt: "desc" }, { requestId: "desc" }],
      take: limit + 1,
    });

    const page = rows.slice(0, limit);
    const totals = page.length
      ? await db.$queryRaw<{ requestId: string; spend: string }[]>(Prisma.sql`
      SELECT request_id::text AS "requestId", SUM(nanorupees)::text AS spend
      FROM (
        SELECT DISTINCT ON (request_id, event->>'reservationId') request_id,
          (event->>'totalNanorupees')::numeric AS nanorupees
        FROM trace_records
        WHERE request_id IN (${Prisma.join(page.map((row) => Prisma.sql`${row.requestId}::uuid`))})
          AND team_id = ${input.teamId} AND kind = 'budget'
          AND event->>'status' = 'settled' AND event->>'reservationId' IS NOT NULL
          AND event->>'totalNanorupees' ~ '^[0-9]{1,30}$'
        ORDER BY request_id, event->>'reservationId', occurred_at DESC, event_id DESC
      ) costs GROUP BY request_id`)
      : [];
    const primarySpend = new Map(
      totals.map((total) => [total.requestId, total.spend]),
    );

    return {
      items: page.map((row) => ({
        primaryConfirmedNanorupees: primarySpend.get(row.requestId) ?? null,
        ...row,
        status:
          row.status === "started" &&
          Date.now() - row.createdAt.getTime() > 120_000
            ? "outcome_unknown"
            : row.status,
        validityAgreement:
          row.candidateValid === null
            ? null
            : row.primaryValid === row.candidateValid,
        candidateNanorupees: row.candidateNanorupees?.toString() ?? null,
      })),
      truncated: rows.length > limit,
    };
  },
});

export type ExperimentReports = ReturnType<typeof createExperimentReports>;
