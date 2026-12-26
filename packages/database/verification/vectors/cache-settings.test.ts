import assert from "node:assert/strict";
import {
  createCacheSettingsStore,
  CacheSettingsError,
  createSemanticCacheStore,
} from "../../src/index.js";
import { fixture, verify, direction } from "./vector.fixtures.js";

verify(
  "cache settings defaults, CAS concurrency, tenant isolation and SQL bounds are durable",
  async (t) => {
    const f = await fixture();
    const store = createCacheSettingsStore(f.database.db);
    const other = createCacheSettingsStore(f.replica.db);

    t.after(() => f.cleanup());

    assert.equal((await store.get(f.team.id))?.revision, 0);

    const results = await Promise.allSettled([
      store.configure(f.team.id, 0, { ttlSeconds: 60, minSimilarity: 0.9 }),
      other.configure(f.team.id, 0, { ttlSeconds: 120, minSimilarity: 0.95 }),
    ]);

    assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
    assert.ok(
      results.some(
        (x) =>
          x.status === "rejected" &&
          x.reason instanceof CacheSettingsError &&
          x.reason.code === "cache_settings_revision_conflict",
      ),
    );
    assert.equal((await other.get(f.team.id))?.revision, 1);
    assert.equal((await other.get(f.other.id))?.ttlSeconds, 3600);
    await assert.rejects(
      f.database.db
        .$executeRaw`UPDATE team_cache_settings SET config = '{"ttlSeconds":0,"minSimilarity":0.94}'::jsonb WHERE team_id = ${f.team.id}::uuid`,
    );
    await assert.rejects(
      f.database.db
        .$executeRaw`UPDATE team_cache_settings SET revision = 0 WHERE team_id = ${f.team.id}::uuid`,
    );

    await f.database.db.team.update({
      where: { id: f.team.id },
      data: { active: false },
    });

    assert.equal(await store.get(f.team.id), undefined);
  },
);

verify(
  "semantic TTL accepts up to 24 hours, preserves idempotent expiry and rejects a changed lifetime",
  async (t) => {
    const f = await fixture();
    const store = createSemanticCacheStore(f.database.db);
    const input = {
      ...f.key(),
      contextHash: "a".repeat(64),
      intent: "refund-timing" as const,
      vector: direction(),
      model: "synthetic",
      content: "Public answer",
      ttlSeconds: 86400,
    };

    t.after(() => f.cleanup());

    const first = await store.put(input);
    const retry = await store.put(input);

    assert.equal(
      first.expiresAt.getTime() - first.createdAt.getTime(),
      86400000,
    );
    assert.deepEqual(first, retry);
    await assert.rejects(store.put({ ...input, ttlSeconds: 60 }));
  },
);
