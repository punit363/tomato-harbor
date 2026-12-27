import { cacheMetricsQuery, cacheTotalsQuery } from "./cache-metrics.js";
import type { CacheStageMetrics, CacheTotals } from "./observability.types.js";
import { traceEventSchema } from "@tomato/contracts";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import type {
  ObservabilityStore,
  TrafficSummary,
  SpendTotals,
} from "./observability.types.js";
import {
  assertLimit,
  assertUuid,
  assertWindow,
  settlementFilter,
  spendColumns,
  terminalRequests,
} from "./queries.js";

type EventRow = { event: unknown; event_id: string; occurred_at: Date };

export const createObservabilityStore = (
  db: PrismaClient,
): ObservabilityStore => {
  // Read-only queries have bounded execution time independently of HTTP disconnects.
  const read = <T>(query: (tx: Prisma.TransactionClient) => Promise<T>) =>
    db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL statement_timeout = '5000ms'`;

        return query(tx);
      },
      { maxWait: 2000, timeout: 8000, isolationLevel: "RepeatableRead" },
    );

  return {
    search: async (input) => {
      assertWindow(input);
      assertLimit(input.limit);

      if (input.sessionId !== undefined) {
        if (!input.teamId) throw new Error("Session search requires a team");

        assertUuid(input.sessionId);
      }

      if (input.before) {
        assertUuid(input.before.eventId);

        if (!Number.isFinite(Date.parse(input.before.occurredAt))) {
          throw new Error("Invalid trace cursor");
        }
      }

      if (
        input.status &&
        !["success", "error", "cancelled"].includes(input.status)
      ) {
        throw new Error("Invalid trace status");
      }

      if (input.provider && !["openai", "gemini"].includes(input.provider)) {
        throw new Error("Invalid trace provider");
      }

      const rows = await read((tx) =>
        tx.$queryRaw<EventRow[]>(Prisma.sql`
        ${terminalRequests(input)}
        SELECT event_id, occurred_at, event FROM terminal
        WHERE true
          ${input.status ? Prisma.sql`AND event->>'status' = ${input.status}` : Prisma.empty}
          ${
            input.before
              ? Prisma.sql`AND (occurred_at, event_id) <
            (${new Date(input.before.occurredAt)}, ${input.before.eventId}::uuid)`
              : Prisma.empty
          }
          ${
            input.provider
              ? Prisma.sql`AND EXISTS (
            SELECT 1 FROM trace_records attempt
            WHERE attempt.request_id = terminal.request_id AND attempt.kind = 'attempt'
              ${input.sessionId ? Prisma.sql`AND attempt.team_id = ${input.teamId} AND attempt.session_id = ${input.sessionId}::uuid` : Prisma.empty}
              AND attempt.event->>'provider' = ${input.provider}
          )`
              : Prisma.empty
          }
        ORDER BY occurred_at DESC, event_id DESC LIMIT ${input.limit + 1}
      `),
      );
      const page = rows.slice(0, input.limit);
      const last = page.at(-1);

      return {
        items: page.map((row) => traceEventSchema.parse(row.event)),
        next:
          rows.length > input.limit && last
            ? {
                occurredAt: last.occurred_at.toISOString(),
                eventId: last.event_id,
              }
            : null,
      };
    },
    timeline: async (requestId) => {
      assertUuid(requestId);

      const rows = await read((tx) =>
        tx.traceRecord.findMany({
          where: { requestId },
          orderBy: [{ occurredAt: "asc" }, { eventId: "asc" }],
          take: 501,
          select: { event: true },
        }),
      );

      if (!rows.length) return null;

      const events = rows
        .slice(0, 500)
        .map((row) => traceEventSchema.parse(row.event));

      return {
        events,
        truncated: rows.length > 500,
        terminalObserved: events.some((event) => event.kind === "request"),
      };
    },
    summary: async (input) => {
      assertWindow(input);

      return read(async (tx) => {
        const traffic = await tx.$queryRaw<TrafficSummary[]>(Prisma.sql`
          ${terminalRequests(input)},
          routing AS (
            SELECT event,
              jsonb_typeof(event->'fallbackAttempted') = 'boolean'
              AND jsonb_typeof(event->'routeAttempts') = 'number'
              AND event->'routeAttempts' > '0'::jsonb AS routed
            FROM terminal
          )
          SELECT COUNT(*)::text AS requests,
            COUNT(*) FILTER (WHERE event->>'status' = 'success')::text AS successes,
            COUNT(*) FILTER (WHERE event->>'status' = 'error')::text AS errors,
            COUNT(*) FILTER (WHERE event->>'status' = 'cancelled')::text AS cancellations,
            (COUNT(*) FILTER (WHERE event->>'status' = 'error'))::double precision
              / NULLIF(COUNT(*), 0) AS "errorRate",
            COUNT(*) FILTER (WHERE routed AND event->'fallbackAttempted' = 'true'::jsonb)::text AS "fallbackAttempts",
            COUNT(*) FILTER (WHERE routed)::text AS "routingSamples",
            (COUNT(*) FILTER (WHERE routed AND event->'fallbackAttempted' = 'true'::jsonb))::double precision
              / NULLIF(COUNT(*) FILTER (WHERE routed), 0) AS "fallbackRate",
            COUNT(*) FILTER (WHERE jsonb_typeof(event->'durationMs') = 'number')::text AS "latencySamples",
            percentile_cont(0.50) WITHIN GROUP (ORDER BY
              CASE WHEN jsonb_typeof(event->'durationMs') = 'number'
                THEN (event->>'durationMs')::double precision END) AS "p50Ms",
            percentile_cont(0.95) WITHIN GROUP (ORDER BY
              CASE WHEN jsonb_typeof(event->'durationMs') = 'number'
                THEN (event->>'durationMs')::double precision END) AS "p95Ms"
          FROM routing
        `);
        const spend = await tx.$queryRaw<SpendTotals[]>(Prisma.sql`
          SELECT ${spendColumns} FROM budget_settlements WHERE ${settlementFilter(input)}
        `);

        const stages = await tx.$queryRaw<CacheStageMetrics[]>(
          cacheMetricsQuery(input),
        );
        const totals = await tx.$queryRaw<CacheTotals[]>(
          cacheTotalsQuery(input),
        );

        return {
          traffic: traffic[0]!,
          confirmedSpend: spend[0]!,
          cache: { stages, totals: totals[0]! },
        };
      });
    },
    spend: async (input) => {
      assertWindow(input);
      assertLimit(input.limit);

      if (input.afterTeamId) assertUuid(input.afterTeamId);

      const rows = await read((tx) =>
        tx.$queryRaw<(SpendTotals & { teamId: string })[]>(Prisma.sql`
        SELECT team_id::text AS "teamId", ${spendColumns}
        FROM budget_settlements WHERE ${settlementFilter(input)}
          ${input.afterTeamId ? Prisma.sql`AND team_id > ${input.afterTeamId}::uuid` : Prisma.empty}
        GROUP BY team_id ORDER BY team_id LIMIT ${input.limit + 1}
      `),
      );
      const items = rows.slice(0, input.limit);

      return {
        items,
        nextTeamId: rows.length > input.limit ? items.at(-1)!.teamId : null,
      };
    },
  };
};
