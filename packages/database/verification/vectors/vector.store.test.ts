import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { VectorStoreError } from "../../src/index.js";
import {
  fixture,
  verify,
  direction,
  profileA,
  profileB,
} from "./vector.fixtures.js";

verify(
  "vectors persist across database clients and return candidate metadata without raw embeddings",
  async (t) => {
    const f = await fixture();
    const key = f.key();

    t.after(() => f.cleanup());

    const saved = await f.store.put({ ...key, vector: direction() });
    const matches = await f.second.search({ ...f.scope, vector: direction() });

    assert.equal(saved.candidateId, key.candidateId);
    assert.ok(saved.createdAt instanceof Date);
    assert.equal(matches.length, 1);
    assert.equal(matches[0]!.similarity, 1);
    assert.deepEqual(Object.keys(matches[0]!).sort(), [
      "candidateId",
      "createdAt",
      "similarity",
    ]);
    assert.equal(
      (
        await f.database.db.embeddingCandidate.findMany({
          where: { teamId: f.team.id },
        })
      ).length,
      1,
    );
  },
);

verify(
  "exact cosine search ranks positive, orthogonal and opposite candidates and applies limits",
  async (t) => {
    const f = await fixture();
    const keys = [f.key(), f.key(), f.key(), f.key()];
    const vectors = [
      direction(),
      direction(4, 3),
      direction(0, 1),
      direction(-1, 0),
    ];

    t.after(() => f.cleanup());

    for (const [index, key] of keys.entries())
      await f.store.put({ ...key, vector: vectors[index]! });

    const matches = await f.store.search({
      ...f.scope,
      vector: direction(),
      limit: 4,
    });

    assert.deepEqual(
      matches.map((row) => row.candidateId),
      keys.map((key) => key.candidateId),
    );
    for (const [index, expected] of [1, 0.8, 0, -1].entries())
      assert.ok(Math.abs(matches[index]!.similarity - expected) < 1e-6);
    assert.equal(
      (await f.store.search({ ...f.scope, vector: direction(), limit: 1 }))[0]!
        .candidateId,
      keys[0]!.candidateId,
    );
  },
);

verify(
  "team and embedding-profile filters precede ranking/limit even when foreign vectors are closer",
  async (t) => {
    const f = await fixture();
    const id = randomUUID();

    t.after(() => f.cleanup());

    await f.store.put({ ...f.scope, candidateId: id, vector: direction(0, 1) });
    await f.store.put({
      ...f.scope,
      profileId: profileB,
      candidateId: id,
      vector: direction(),
    });
    await f.store.put({
      teamId: f.other.id,
      profileId: profileA,
      candidateId: id,
      vector: direction(),
    });

    const matches = await f.store.search({
      ...f.scope,
      vector: direction(),
      limit: 1,
    });

    assert.equal(matches.length, 1);
    assert.equal(matches[0]!.similarity, 0);
    assert.equal(
      (
        await f.store.search({
          ...f.scope,
          profileId: `embedding-v1-${"c".repeat(64)}`,
          vector: direction(),
        })
      ).length,
      0,
    );
    assert.equal(
      (
        await f.store.search({
          teamId: f.other.id,
          profileId: profileA,
          vector: direction(),
        })
      )[0]!.similarity,
      1,
    );
  },
);

verify(
  "identical retries retain creation time; conflicting scoped candidate IDs never replace vectors",
  async (t) => {
    const f = await fixture();
    const key = f.key();

    t.after(() => f.cleanup());

    const first = await f.store.put({ ...key, vector: direction() });
    const again = await f.second.put({ ...key, vector: direction(10) });

    assert.deepEqual(again, first);
    await assert.rejects(
      f.store.put({ ...key, vector: direction(0, 1) }),
      (error) =>
        error instanceof VectorStoreError &&
        error.code === "vector_candidate_conflict",
    );
    assert.equal(
      (await f.store.search({ ...f.scope, vector: direction() }))[0]!
        .similarity,
      1,
    );
    assert.equal(
      await f.database.db.embeddingCandidate.count({
        where: { teamId: f.team.id },
      }),
      1,
    );
  },
);

verify(
  "simultaneous identical inserts are idempotent and conflicting inserts have only one winner",
  async (t) => {
    const f = await fixture();
    const same = f.key();
    const different = f.key();

    t.after(() => f.cleanup());

    const results = await Promise.all([
      f.store.put({ ...same, vector: direction() }),
      f.second.put({ ...same, vector: direction() }),
    ]);
    const conflicts = await Promise.allSettled([
      f.store.put({ ...different, vector: direction() }),
      f.second.put({ ...different, vector: direction(0, 1) }),
    ]);

    assert.deepEqual(results[0], results[1]);
    assert.equal(
      conflicts.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.ok(
      conflicts.some(
        (result) =>
          result.status === "rejected" &&
          result.reason instanceof VectorStoreError &&
          result.reason.code === "vector_candidate_conflict",
      ),
    );
    assert.equal(
      await f.database.db.embeddingCandidate.count({
        where: { teamId: f.team.id },
      }),
      2,
    );
  },
);

verify(
  "equal-distance ties have stable UUID order across clients",
  async (t) => {
    const f = await fixture();
    const keys = [f.key(), f.key(), f.key()];

    t.after(() => f.cleanup());

    for (const key of keys) await f.store.put({ ...key, vector: direction() });

    const expected = keys.map((key) => key.candidateId).sort();

    assert.deepEqual(
      (await f.store.search({ ...f.scope, vector: direction() })).map(
        (row) => row.candidateId,
      ),
      expected,
    );
    assert.deepEqual(
      (await f.second.search({ ...f.scope, vector: direction() })).map(
        (row) => row.candidateId,
      ),
      expected,
    );
  },
);

verify(
  "inactive/missing teams cannot insert or search; inactive vectors remain removable for cleanup",
  async (t) => {
    const f = await fixture();
    const key = f.key();

    t.after(() => f.cleanup());

    await f.store.put({ ...key, vector: direction() });
    await f.database.db.team.update({
      where: { id: f.team.id },
      data: { active: false },
    });

    for (const teamId of [f.team.id, randomUUID()]) {
      await assert.rejects(
        f.store.put({ ...f.key(), teamId, vector: direction() }),
        (error) =>
          error instanceof VectorStoreError &&
          error.code === "vector_team_unavailable",
      );
      assert.deepEqual(
        await f.store.search({ ...f.scope, teamId, vector: direction() }),
        [],
      );
    }

    assert.equal(await f.store.remove(key), true);
    assert.equal(await f.store.remove(key), false);
  },
);

verify("deleting a candidate is scoped by both team and profile", async (t) => {
  const f = await fixture();
  const key = f.key();

  t.after(() => f.cleanup());

  await f.store.put({ ...key, vector: direction() });
  await f.store.put({ ...key, teamId: f.other.id, vector: direction() });
  await f.store.put({ ...key, profileId: profileB, vector: direction() });

  assert.equal(
    await f.store.remove({
      ...key,
      profileId: `embedding-v1-${"c".repeat(64)}`,
    }),
    false,
  );
  assert.equal(await f.store.remove(key), true);
  assert.deepEqual(
    await f.store.search({ ...f.scope, vector: direction() }),
    [],
  );
  assert.equal(
    (
      await f.store.search({
        ...f.scope,
        teamId: f.other.id,
        vector: direction(),
      })
    ).length,
    1,
  );
  assert.equal(
    (
      await f.store.search({
        ...f.scope,
        profileId: profileB,
        vector: direction(),
      })
    ).length,
    1,
  );
});

verify(
  "concurrent team deactivation prevents a waiting vector write from being admitted",
  async (t) => {
    const f = await fixture();
    let markEntered!: () => void;
    let releaseWrite!: () => void;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const release = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });

    t.after(() => f.cleanup());

    const disable = f.database.db.$transaction(async (tx) => {
      await tx.team.update({
        where: { id: f.team.id },
        data: { active: false },
      });
      markEntered();

      await release;
    });

    try {
      await entered;

      const rejected = assert.rejects(
        f.second.put({ ...f.key(), vector: direction() }),
        (error) =>
          error instanceof VectorStoreError &&
          error.code === "vector_team_unavailable",
      );

      await new Promise((resolve) => setTimeout(resolve, 20));
      releaseWrite();
      await disable;
      await rejected;

      assert.equal(
        await f.database.db.embeddingCandidate.count({
          where: { teamId: f.team.id },
        }),
        0,
      );
    } finally {
      releaseWrite();
      await disable;
    }
  },
);
