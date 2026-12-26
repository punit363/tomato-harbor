import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture, verify, direction, profileA } from "./vector.fixtures.js";

verify(
  "PostgreSQL enforces dimensions, finite unit vectors, profile IDs and team references independently",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    for (const invalid of [
      { vector: JSON.stringify([1, 0]) },
      { vector: JSON.stringify(Array(768).fill(0)) },
      { vector: JSON.stringify(direction(2)) },
      { vector: `[NaN,${Array(767).fill(0).join(",")}]` },
      { vector: `[Infinity,${Array(767).fill(0).join(",")}]` },
      { profileId: "unversioned" },
      { profileId: profileA + "\n" },
      { teamId: randomUUID() },
    ]) {
      const teamId = invalid.teamId ?? f.team.id;
      const profileId = invalid.profileId ?? profileA;
      const encoded = invalid.vector ?? JSON.stringify(direction());
      const candidateId = randomUUID();

      await assert.rejects(f.database.db.$executeRaw`
      INSERT INTO embedding_candidates (team_id, profile_id, candidate_id, embedding)
      VALUES (${teamId}::uuid, ${profileId}, ${candidateId}::uuid, ${encoded}::vector)`);
    }

    assert.equal(
      await f.database.db.embeddingCandidate.count({
        where: { teamId: f.team.id },
      }),
      0,
    );
  },
);

verify(
  "application validation rejects malformed scope/limits/vectors before any stored row changes",
  async (t) => {
    const f = await fixture();
    const key = f.key();

    t.after(() => f.cleanup());

    await f.store.put({ ...key, vector: direction() });

    for (const value of [
      [],
      Array(767).fill(1),
      Array(768).fill(0),
      [...direction().slice(1), NaN],
    ])
      await assert.rejects(f.store.put({ ...f.key(), vector: value }));

    await assert.rejects(
      f.store.search({ ...f.scope, vector: direction(), limit: 21 }),
    );
    await assert.rejects(
      f.store.search({
        ...f.scope,
        profileId: "x' OR TRUE --",
        vector: direction(),
      }),
    );
    assert.equal(
      await f.database.db.embeddingCandidate.count({
        where: { teamId: f.team.id },
      }),
      1,
    );
    assert.equal(
      (await f.store.search({ ...f.scope, vector: direction() }))[0]!
        .candidateId,
      key.candidateId,
    );
  },
);
