import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import type { LatencyObservation, LatencyTarget } from "./routing.types.js";
import { routingTransaction } from "./routing.transaction.js";

export const readRoutingLatencies = async (
  db: PrismaClient,
  targets: readonly LatencyTarget[],
): Promise<LatencyObservation[]> => {
  if (
    !targets.length ||
    targets.length > 10 ||
    targets.some(
      (target) =>
        !["openai", "gemini"].includes(target.provider) ||
        !/^[a-f0-9]{64}$/.test(target.modelHash),
    )
  ) {
    throw new Error("Invalid latency targets");
  }

  const matches = targets.map(
    (target) =>
      Prisma.sql`(event->>'provider' = ${target.provider} AND event->>'modelHash' = ${target.modelHash})`,
  );

  return routingTransaction(db, (tx) =>
    tx.$queryRaw<LatencyObservation[]>(Prisma.sql`
    WITH recent AS (
      SELECT DISTINCT ON (event->>'attemptId') event
      FROM trace_records
      WHERE kind = 'attempt' AND occurred_at >= NOW() - INTERVAL '15 minutes' AND occurred_at <= NOW()
        AND event->>'attemptId' IS NOT NULL
        AND (${Prisma.join(matches, " OR ")})
      ORDER BY event->>'attemptId', occurred_at DESC, event_id DESC
    ), bounded AS (
      SELECT event FROM recent WHERE event->>'status' = 'success'
        AND jsonb_typeof(event->'firstChunkMs') = 'number'
      ORDER BY (event->>'occurredAt')::timestamptz DESC LIMIT 1000
    )
    SELECT event->>'provider' AS provider, event->>'modelHash' AS "modelHash",
      COUNT(*)::int AS samples,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY (event->>'firstChunkMs')::double precision) AS "p50Ms"
    FROM bounded GROUP BY event->>'provider', event->>'modelHash'
  `),
  );
};
