import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { TraceEvent } from "@tomato/contracts";
import {
  createDatabase,
  createObservabilityStore,
  createTraceStore,
} from "../../src/index.js";

const url = process.env.TRACE_COMPONENT_TEST_URL;

export const verify = url ? test : test.skip;
export const fixture = async () => {
  const database = createDatabase(url!);
  const store = createObservabilityStore(database.db);
  const traces = createTraceStore(database.db);
  const teamId = randomUUID();
  const otherTeamId = randomUUID();
  const requestIds: string[] = [];
  const window = {
    from: new Date("2001-01-01T00:00:00Z"),
    to: new Date("2001-01-02T00:00:00Z"),
    teamId,
  };
  const event = (changes: Partial<TraceEvent> = {}): TraceEvent => {
    const value: TraceEvent = {
      schemaVersion: 1,
      eventId: randomUUID(),
      requestId: randomUUID(),
      occurredAt: "2001-01-01T12:00:00.000Z",
      kind: "request",
      status: "success",
      durationMs: 100,
      teamId,
      ...changes,
    };

    requestIds.push(value.requestId);

    return value;
  };
  const cleanup = async () => {
    const ids = { in: [teamId, otherTeamId] };

    try {
      await database.db.traceRecord.deleteMany({
        where: { requestId: { in: requestIds } },
      });
      await database.db.budgetSettlement.deleteMany({ where: { teamId: ids } });
      await database.db.budgetReservation.deleteMany({
        where: { teamId: ids },
      });
      await database.db.budgetAccount.deleteMany({ where: { teamId: ids } });
      await database.db.teamBudget.deleteMany({ where: { teamId: ids } });
      await database.db.team.deleteMany({ where: { id: ids } });
    } finally {
      await database.close();
    }
  };

  return {
    database,
    store,
    traces,
    teamId,
    otherTeamId,
    window,
    event,
    cleanup,
  };
};
