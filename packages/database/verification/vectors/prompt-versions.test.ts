import assert from "node:assert/strict";
import { test } from "node:test";
import { createDatabase, createPromptTemplateStore } from "../../src/index.js";

const verify = process.env.VECTOR_COMPONENT_TEST_URL ? test : test.skip;

verify(
  "versions allocate atomically, preserve old bodies and cannot update through SQL",
  async (t) => {
    const db = createDatabase(process.env.VECTOR_COMPONENT_TEST_URL!);
    const store = createPromptTemplateStore(db.db);
    const team = await db.db.team.create({
      data: { name: "Synthetic version team" },
    });
    const other = await db.db.team.create({
      data: { name: "Other version team" },
    });

    t.after(async () => {
      await db.db.promptPromotion.deleteMany({
        where: { teamId: { in: [team.id, other.id] } },
      });
      await db.db.promptProduction.deleteMany({
        where: { teamId: { in: [team.id, other.id] } },
      });
      await db.db.promptVersion.deleteMany({
        where: { teamId: { in: [team.id, other.id] } },
      });
      await db.db.promptTemplate.deleteMany({
        where: { teamId: { in: [team.id, other.id] } },
      });
      await db.db.team.deleteMany({
        where: { id: { in: [team.id, other.id] } },
      });
      await db.close();
    });

    await store.create(team.id, { name: "refund", template: "v1 {{issue}}" });

    const attempts = await Promise.all([
      store.addVersion!(team.id, "refund", 1, "v2 {{issue}}"),
      store.addVersion!(team.id, "refund", 1, "alternate {{issue}}"),
    ]);

    assert.equal(attempts.filter((value) => value === "conflict").length, 1);
    assert.equal(
      (await store.getVersion!(team.id, "refund", 1))?.template,
      "v1 {{issue}}",
    );
    assert.equal(
      (await store.listVersions!(team.id, "refund")).items.length,
      2,
    );
    assert.equal(await store.getVersion!(other.id, "refund", 1), undefined);
    assert.equal(
      await store.addVersion!(other.id, "refund", 1, "foreign"),
      undefined,
    );
    await assert.rejects(
      db.db
        .$executeRaw`UPDATE prompt_versions SET template = 'changed' WHERE team_id = ${team.id}::uuid`,
    );

    await db.db.team.update({
      where: { id: team.id },
      data: { active: false },
    });

    assert.equal(await store.getVersion!(team.id, "refund", 1), undefined);
  },
);
