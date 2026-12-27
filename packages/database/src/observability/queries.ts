import { Prisma } from "../generated/prisma/client.js";
import type { ObservationWindow } from "./observability.types.js";

export const assertWindow = (input: ObservationWindow) => {
  const duration = input.to.getTime() - input.from.getTime();

  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > 31 * 86_400_000
  ) {
    throw new Error("Invalid observation window");
  }

  if (input.teamId !== undefined) assertUuid(input.teamId);
};

export const assertUuid = (value: string) => {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    throw new Error("Invalid observation identifier");
  }
};

export const assertLimit = (value: number) => {
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    throw new Error("Invalid observation limit");
  }
};

export const terminalRequests = (
  input: ObservationWindow & { sessionId?: string },
) => Prisma.sql`
  WITH terminal AS (
    SELECT DISTINCT ON (request_id) request_id, event_id, occurred_at, event
    FROM trace_records
    WHERE kind = 'request'
      AND occurred_at >= ${input.from} AND occurred_at < ${input.to}
      ${input.teamId ? Prisma.sql`AND team_id = ${input.teamId}` : Prisma.empty}
      ${input.sessionId ? Prisma.sql`AND session_id = ${input.sessionId}::uuid` : Prisma.empty}
    ORDER BY request_id, occurred_at DESC, event_id DESC
  )`;

export const settlementFilter = (input: ObservationWindow) => Prisma.sql`
  created_at >= ${input.from} AND created_at < ${input.to}
  ${input.teamId ? Prisma.sql`AND team_id = ${input.teamId}::uuid` : Prisma.empty}`;

export const spendColumns = Prisma.sql`
  COUNT(*)::text AS settlements,
  COALESCE(SUM(tokens), 0)::text AS tokens,
  COALESCE(SUM(nanorupees), 0)::text AS nanorupees`;
