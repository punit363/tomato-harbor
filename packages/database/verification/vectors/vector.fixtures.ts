import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase, createVectorStore } from "../../src/index.js";

export const verify = process.env.VECTOR_COMPONENT_TEST_URL ? test : test.skip;
export const profileA = `embedding-v1-${"a".repeat(64)}`;
export const profileB = `embedding-v1-${"b".repeat(64)}`;

export const direction = (x = 1, y = 0) => [
  x,
  y,
  ...Array<number>(766).fill(0),
];

export const fixture = async () => {
  const database = createDatabase(process.env.VECTOR_COMPONENT_TEST_URL!);
  const replica = createDatabase(process.env.VECTOR_COMPONENT_TEST_URL!);
  const team = await database.db.team.create({
    data: { name: "Synthetic vector team" },
  });
  const other = await database.db.team.create({
    data: { name: "Other synthetic vector team" },
  });
  const scope = { teamId: team.id, profileId: profileA };
  const store = createVectorStore(database.db);
  const second = createVectorStore(replica.db);
  const key = () => ({ ...scope, candidateId: randomUUID() });
  const cleanup = async () => {
    const ids = { in: [team.id, other.id] };

    try {
      await database.db.embeddingCandidate.deleteMany({
        where: { teamId: ids },
      });
      await database.db.teamCacheSettings.deleteMany({
        where: { teamId: ids },
      });
      await database.db.team.deleteMany({ where: { id: ids } });
    } finally {
      await database.close();
      await replica.close();
    }
  };

  return { database, replica, team, other, scope, store, second, key, cleanup };
};
