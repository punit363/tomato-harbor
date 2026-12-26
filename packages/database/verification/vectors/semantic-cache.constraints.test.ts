import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createSemanticCacheStore } from "../../src/index.js";
import { fixture, verify, direction } from "./vector.fixtures.js";

verify(
  "PostgreSQL independently enforces semantic scope, answer, lifetime and vector binding invariants",
  async (t) => {
    const f = await fixture();
    const cache = createSemanticCacheStore(f.database.db);
    const value = {
      ...f.key(),
      vector: direction(),
      contextHash: "a".repeat(64),
      intent: "refund-timing" as const,
      content: "Safe answer",
      model: "synthetic-model",
    };

    t.after(() => f.cleanup());

    await cache.put(value);

    for (const invalid of ["invalid", "b".repeat(63)]) {
      await assert.rejects(
        f.database.db
          .$executeRaw`UPDATE semantic_cache_entries SET context_hash = ${invalid} WHERE candidate_id = ${value.candidateId}::uuid`,
      );
    }

    await assert.rejects(
      f.database.db
        .$executeRaw`UPDATE semantic_cache_entries SET intent = 'arbitrary' WHERE candidate_id = ${value.candidateId}::uuid`,
    );
    await assert.rejects(
      f.database.db
        .$executeRaw`UPDATE semantic_cache_entries SET content = repeat('x', 65537) WHERE candidate_id = ${value.candidateId}::uuid`,
    );
    await assert.rejects(
      f.database.db
        .$executeRaw`UPDATE semantic_cache_entries SET content = '' WHERE candidate_id = ${value.candidateId}::uuid`,
    );
    await assert.rejects(
      f.database.db
        .$executeRaw`UPDATE semantic_cache_entries SET expires_at = created_at + INTERVAL '25 hours' WHERE candidate_id = ${value.candidateId}::uuid`,
    );
    await assert.rejects(
      f.database.db
        .$executeRaw`UPDATE semantic_cache_entries SET expires_at = created_at WHERE candidate_id = ${value.candidateId}::uuid`,
    );
    await assert.rejects(f.database.db.$executeRaw`
    INSERT INTO semantic_cache_entries(team_id,profile_id,candidate_id,context_hash,intent,model,content,expires_at)
    VALUES (${value.teamId}::uuid, ${value.profileId}, ${randomUUID()}::uuid, ${value.contextHash}, ${value.intent}, ${value.model}, ${value.content}, CURRENT_TIMESTAMP + INTERVAL '1 hour')`);

    assert.equal(
      (
        await cache.search({
          teamId: value.teamId,
          profileId: value.profileId,
          contextHash: value.contextHash,
          intent: value.intent,
          vector: value.vector,
        })
      )[0]?.content,
      "Safe answer",
    );
  },
);
