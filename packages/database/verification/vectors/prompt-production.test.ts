import assert from "node:assert/strict";
import { test } from "node:test";
import { createDatabase, createPromptTemplateStore } from "../../src/index.js";

const verify = process.env.VECTOR_COMPONENT_TEST_URL ? test : test.skip;

verify(
  "production releases serialize concurrent edits, audit atomically and preserve immutable pins",
  async (t) => {
    const db = createDatabase(process.env.VECTOR_COMPONENT_TEST_URL!);
    const store = createPromptTemplateStore(db.db);
    const team = await db.db.team.create({
      data: { name: "Synthetic release team" },
    });
    const other = await db.db.team.create({
      data: { name: "Other release team" },
    });

    t.after(async () => {
      const where = { teamId: { in: [team.id, other.id] } };

      await db.db.promptPromotion.deleteMany({ where });
      await db.db.promptProduction.deleteMany({ where });
      await db.db.promptVersion.deleteMany({ where });
      await db.db.promptTemplate.deleteMany({ where });
      await db.db.team.deleteMany({
        where: { id: { in: [team.id, other.id] } },
      });
      await db.close();
    });

    await store.create(team.id, { name: "refund", template: "v1 {{issue}}" });
    await store.addVersion!(team.id, "refund", 1, "v2 {{issue}}");
    await store.addVersion!(team.id, "refund", 2, "v3 {{issue}}");

    assert.equal((await store.getProduction!(team.id, "refund"))?.version, 1);
    assert.equal(
      (await store.listPromotions!(team.id, "refund")).items[0]
        ?.previousVersion,
      null,
    );

    // A rejected audit insert must also roll back the pointer update.
    await db.db.promptPromotion.create({
      data: {
        teamId: team.id,
        name: "refund",
        revision: 2,
        version: 2,
        previousVersion: 1,
      },
    });
    await assert.rejects(
      store.setProduction!(team.id, "refund", {
        expectedRevision: 1,
        version: 2,
      }),
    );
    assert.equal((await store.getProduction!(team.id, "refund"))?.revision, 1);
    await db.db.promptPromotion.delete({
      where: {
        teamId_name_revision: { teamId: team.id, name: "refund", revision: 2 },
      },
    });

    const changes = await Promise.all([
      store.setProduction!(team.id, "refund", {
        version: 2,
        expectedRevision: 1,
      }),
      store.setProduction!(team.id, "refund", {
        version: 3,
        expectedRevision: 1,
      }),
    ]);

    assert.equal(changes.filter((row) => row === "conflict").length, 1);
    assert.equal((await store.getProduction!(team.id, "refund"))?.revision, 2);
    assert.equal(
      (await store.getVersion!(team.id, "refund", 1))?.template,
      "v1 {{issue}}",
    );
    assert.equal(
      (await store.listPromotions!(team.id, "refund")).items.length,
      2,
    );

    const rollback = await store.setProduction!(team.id, "refund", {
      version: 1,
      expectedRevision: 2,
    });

    assert.notEqual(rollback, "conflict");
    assert.equal((await store.getProduction!(team.id, "refund"))?.revision, 3);
    assert.equal((await store.getProduction!(team.id, "refund"))?.version, 1);
    assert.equal(
      (await store.listPromotions!(team.id, "refund", 2)).items[0]?.version,
      1,
    );
    assert.equal(await store.getProduction!(other.id, "refund"), undefined);
    assert.equal(
      await store.setProduction!(other.id, "refund", {
        version: 1,
        expectedRevision: 1,
      }),
      undefined,
    );
    assert.equal(
      await store.setProduction!(team.id, "refund", {
        version: 4,
        expectedRevision: 3,
      }),
      undefined,
    );
    assert.equal((await store.getProduction!(team.id, "refund"))?.revision, 3);

    await assert.rejects(
      db.db
        .$executeRaw`UPDATE prompt_promotions SET version = 2 WHERE team_id = ${team.id}::uuid`,
    );
    await assert.rejects(
      db.db
        .$executeRaw`UPDATE prompt_production SET version = 99 WHERE team_id = ${team.id}::uuid`,
    );

    await db.db.team.update({
      where: { id: team.id },
      data: { active: false },
    });

    assert.equal(await store.getProduction!(team.id, "refund"), undefined);
    assert.equal(
      await store.setProduction!(team.id, "refund", {
        version: 2,
        expectedRevision: 3,
      }),
      undefined,
    );
    assert.equal(
      (await store.listPromotions!(team.id, "refund")).items.length,
      0,
    );
  },
);
