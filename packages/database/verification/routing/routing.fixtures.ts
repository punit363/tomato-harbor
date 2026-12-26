import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { RoutingConfiguration } from "@tomato/contracts";
import {
  createDatabase,
  createRoutingStore,
  createTraceStore,
} from "../../src/index.js";

export const verify = process.env.ROUTING_COMPONENT_TEST_URL ? test : test.skip;
export const config = (): RoutingConfiguration => ({
  schemaVersion: 1,
  defaultPolicy: {
    strategy: "priority",
    candidates: [
      { provider: "openai", model: "synthetic-model" },
      { provider: "gemini", model: "other-model" },
    ],
  },
  routes: [],
});
export const fixture = async () => {
  const database = createDatabase(process.env.ROUTING_COMPONENT_TEST_URL!);
  const replica = createDatabase(process.env.ROUTING_COMPONENT_TEST_URL!);
  const team = await database.db.team.create({
    data: { name: "Synthetic routing fixture" },
  });
  const other = await database.db.team.create({
    data: { name: "Other routing fixture" },
  });
  const requests: string[] = [];
  const requestId = () => {
    const id = randomUUID();

    requests.push(id);

    return id;
  };
  const cleanup = async () => {
    try {
      await database.db.traceRecord.deleteMany({
        where: { requestId: { in: requests } },
      });
      await database.db.teamTopicPolicy.deleteMany({
        where: { teamId: { in: [team.id, other.id] } },
      });
      await database.db.teamRoutingPolicy.deleteMany({
        where: { teamId: { in: [team.id, other.id] } },
      });
      await database.db.team.deleteMany({
        where: { id: { in: [team.id, other.id] } },
      });
    } finally {
      await database.close();
      await replica.close();
    }
  };

  return {
    database,
    replica,
    team,
    other,
    requestId,
    cleanup,
    store: createRoutingStore(database.db),
    second: createRoutingStore(replica.db),
    traces: createTraceStore(database.db),
  };
};
