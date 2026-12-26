import assert from "node:assert/strict";
import { test } from "node:test";
import { createDatabase, createPromptTemplateStore } from "../../src/index.js";

const verify = process.env.VECTOR_COMPONENT_TEST_URL ? test : test.skip;

verify(
  "previous gateway writes after migration still receive v1 and can append v2",
  async (t) => {
    const db = createDatabase(process.env.VECTOR_COMPONENT_TEST_URL!);
    const store = createPromptTemplateStore(db.db);
    const team = await db.db.team.create({
      data: { name: "Synthetic previous gateway" },
    });

    t.after(async () => {
      await db.db.promptPromotion.deleteMany({ where: { teamId: team.id } });
      await db.db.promptProduction.deleteMany({ where: { teamId: team.id } });
      await db.db.promptVersion.deleteMany({ where: { teamId: team.id } });
      await db.db.promptTemplate.deleteMany({ where: { teamId: team.id } });
      await db.db.team.delete({ where: { id: team.id } });
      await db.close();
    });

    // The previous gateway inserts only this parent row, without knowing about versions.
    const parent = await db.db.promptTemplate.create({
      data: {
        teamId: team.id,
        name: "refund",
        template: "Original {{issue}}",
        createdAt: new Date("2001-01-01T12:00:00Z"),
      },
    });
    const initial = await store.getVersion!(team.id, "refund", 1);

    assert.equal(initial?.template, parent.template);
    assert.equal(
      initial?.createdAt.toISOString(),
      parent.createdAt.toISOString(),
    );
    assert.equal(
      (await store.addVersion!(team.id, "refund", 1, "Revised {{issue}}")) !==
        "conflict",
      true,
    );
    assert.equal(
      (await store.getVersion!(team.id, "refund", 2))?.template,
      "Revised {{issue}}",
    );
  },
);
