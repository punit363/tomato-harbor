import { Prisma } from "../generated/prisma/client.js";
import type { ObservationWindow } from "./observability.types.js";
import { terminalRequests } from "./queries.js";

export const cacheMetricsQuery = (window: ObservationWindow) => Prisma.sql`
  ${terminalRequests(window)}
  SELECT stage,
    COUNT(*)::text AS observed,
    COUNT(*) FILTER (WHERE outcome = 'hit')::text AS hits,
    COUNT(*) FILTER (WHERE outcome = 'miss')::text AS misses,
    COUNT(*) FILTER (WHERE outcome = 'bypass')::text AS bypasses,
    COUNT(*) FILTER (WHERE outcome = 'unavailable')::text AS unavailable,
    (COUNT(*) FILTER (WHERE outcome = 'hit'))::float8 /
      NULLIF(COUNT(*) FILTER (WHERE outcome IN ('hit','miss')), 0) AS "hitRate"
  FROM terminal CROSS JOIN LATERAL (VALUES
    ('exact', event->>'cacheExact'), ('semantic', event->>'cacheSemantic')
  ) stages(stage, outcome)
  WHERE outcome IS NOT NULL GROUP BY stage ORDER BY stage`;

export const cacheTotalsQuery = (window: ObservationWindow) => Prisma.sql`
  ${terminalRequests(window)}
  SELECT COUNT(*) FILTER (WHERE event ? 'cacheLookupMs')::text AS "latencySamples",
    percentile_cont(0.50) WITHIN GROUP (ORDER BY (event->>'cacheLookupMs')::float8) AS "p50LookupMs",
    percentile_cont(0.95) WITHIN GROUP (ORDER BY (event->>'cacheLookupMs')::float8) AS "p95LookupMs",
    COUNT(*) FILTER (WHERE event->>'status' = 'success' AND (event->>'cacheExact' = 'hit' OR event->>'cacheSemantic' = 'hit') AND event ? 'cacheGrossOutputNanorupees')::text AS "estimatedHitSamples",
    SUM(CASE WHEN event->>'status' = 'success' AND (event->>'cacheExact' = 'hit' OR event->>'cacheSemantic' = 'hit') THEN (event->>'cacheGrossOutputNanorupees')::numeric END)::text AS "estimatedGrossOutputNanorupees",
    COALESCE(SUM((event->>'cacheEmbeddingAttempts')::int),0)::text AS "embeddingAttempts"
  FROM terminal`;
