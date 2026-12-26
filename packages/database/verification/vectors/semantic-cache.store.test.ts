import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createSemanticCacheStore, VectorStoreError } from "../../src/index.js";
import { fixture, verify, direction, profileB } from "./vector.fixtures.js";

const query = ({
  teamId,
  profileId,
  contextHash,
  intent,
  vector,
}: ReturnType<Awaited<ReturnType<typeof semanticFixture>>["value"]>) => ({
  teamId,
  profileId,
  contextHash,
  intent,
  vector,
});

const semanticFixture = async () => {
  const f = await fixture();
  const store = createSemanticCacheStore(f.database.db);
  const otherStore = createSemanticCacheStore(f.replica.db);
  const value = () => ({
    ...f.key(),
    contextHash: "a".repeat(64),
    intent: "refund-timing" as const,
    model: "synthetic-model",
    content: "Several business days.",
    vector: direction(),
  });
  const expire = (key: ReturnType<typeof value>) =>
    f.database.db.semanticCacheEntry.update({
      where: {
        teamId_profileId_candidateId: {
          teamId: key.teamId,
          profileId: key.profileId,
          candidateId: key.candidateId,
        },
      },
      data: {
        createdAt: new Date(Date.now() - 7200000),
        expiresAt: new Date(Date.now() - 3600000),
      },
    });

  return { ...f, cache: store, otherCache: otherStore, value, expire };
};

verify(
  "semantic answer bindings persist atomically and retries never extend their lifetime",
  async (t) => {
    const f = await semanticFixture();
    const value = f.value();

    t.after(() => f.cleanup());

    const saved = await f.cache.put(value);
    const retried = await f.otherCache.put(value);
    const rows = await f.otherCache.search({
      ...query(value),
      minSimilarity: 0.94,
    });

    assert.deepEqual(retried, saved);
    assert.equal(
      saved.expiresAt.getTime() - saved.createdAt.getTime(),
      3600000,
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.content, value.content);
    assert.ok(rows[0]!.similarity > 0.9999);
    assert.equal(
      await f.database.db.embeddingCandidate.count({
        where: { teamId: f.team.id },
      }),
      1,
    );
  },
);

verify(
  "semantic filtering excludes closer foreign, stale, wrong-intent and wrong-context vectors before ranking",
  async (t) => {
    const f = await semanticFixture();
    const valid = { ...f.value(), vector: direction(0.96, 0.28) };
    const expired = f.value();

    t.after(() => f.cleanup());

    await f.cache.put(valid);
    await f.cache.put({ ...f.value(), teamId: f.other.id });
    await f.cache.put({ ...f.value(), profileId: profileB });
    await f.cache.put({ ...f.value(), contextHash: "b".repeat(64) });
    await f.cache.put({ ...f.value(), intent: "refund-policy" });
    await f.cache.put(expired);
    await f.expire(expired);

    const rows = await f.cache.search({
      ...query(valid),
      vector: direction(),
      minSimilarity: 0.94,
    });

    assert.equal(rows[0]?.candidateId, valid.candidateId);
    assert.ok(Math.abs(rows[0]!.similarity - 0.96) < 0.00001);
    assert.equal(
      (
        await f.cache.search({
          ...query(valid),
          vector: direction(),
          minSimilarity: 0.99,
        })
      ).length,
      0,
    );
  },
);

verify(
  "conflicting metadata and concurrent writers cannot replace an existing answer",
  async (t) => {
    const f = await semanticFixture();
    const value = f.value();

    t.after(() => f.cleanup());

    const outcomes = await Promise.allSettled([
      f.cache.put(value),
      f.otherCache.put({ ...value, content: "Different answer" }),
    ]);

    assert.equal(
      outcomes.filter((outcome) => outcome.status === "fulfilled").length,
      1,
    );
    assert.equal(
      outcomes.filter(
        (outcome) =>
          outcome.status === "rejected" &&
          outcome.reason instanceof VectorStoreError &&
          outcome.reason.code === "vector_candidate_conflict",
      ).length,
      1,
    );

    const first = (await f.cache.search(query(value)))[0]!;

    await assert.rejects(
      f.cache.put({ ...value, content: "Cannot overwrite" }),
      VectorStoreError,
    );

    assert.equal(
      (await f.cache.search(query(value)))[0]?.content,
      first.content,
    );
  },
);

verify(
  "failed answer insertion rolls back its vector and rejects invalid metadata safely",
  async (t) => {
    const f = await semanticFixture();
    const value = f.value();

    t.after(() => f.cleanup());

    await assert.rejects(
      f.cache.put({ ...value, content: " " }),
      VectorStoreError,
    );

    assert.equal(
      await f.database.db.embeddingCandidate.count({
        where: { teamId: f.team.id },
      }),
      0,
    );
    assert.equal(
      await f.database.db.semanticCacheEntry.count({
        where: { teamId: f.team.id },
      }),
      0,
    );

    for (const invalid of [
      { ...value, contextHash: "unsafe" },
      { ...value, content: "🙂".repeat(20000) },
      { ...value, vector: [1] },
    ]) {
      await assert.rejects(
        f.cache.put(invalid),
        (error) =>
          error instanceof VectorStoreError &&
          error.code === "invalid_vector_input",
      );
    }
  },
);

verify("inactive teams cannot serve or insert semantic answers", async (t) => {
  const f = await semanticFixture();
  const value = f.value();

  t.after(() => f.cleanup());

  await f.cache.put(value);
  await f.database.db.team.update({
    where: { id: f.team.id },
    data: { active: false },
  });

  assert.deepEqual(await f.cache.search(query(value)), []);
  await assert.rejects(
    f.cache.put({ ...value, candidateId: randomUUID() }),
    (error) =>
      error instanceof VectorStoreError &&
      error.code === "vector_team_unavailable",
  );
});

verify(
  "expired-entry cleanup removes bound vectors but preserves live answers and unrelated vectors",
  async (t) => {
    const f = await semanticFixture();
    const stale = f.value();
    const live = f.value();
    const unrelated = f.key();

    t.after(() => f.cleanup());

    await f.cache.put(stale);
    await f.cache.put(live);
    await f.store.put({ ...unrelated, vector: direction() });
    await f.expire(stale);

    assert.equal(await f.cache.pruneExpired(), 1);
    assert.equal(await f.cache.pruneExpired(), 0);
    assert.equal(
      await f.database.db.semanticCacheEntry.count({
        where: { teamId: f.team.id },
      }),
      1,
    );
    assert.equal(
      await f.database.db.embeddingCandidate.count({
        where: { teamId: f.team.id },
      }),
      2,
    );
    assert.equal(
      (await f.cache.search(query(live)))[0]?.candidateId,
      live.candidateId,
    );
  },
);
