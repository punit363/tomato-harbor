import assert from "node:assert/strict";
import { test } from "node:test";
import { createDatabase, createPromptTemplateStore } from "../../src/index.js";

const verify = process.env.VECTOR_COMPONENT_TEST_URL ? test : test.skip;

verify(
  "prompt persistence isolates teams, handles concurrent name conflicts and rejects inactive reads",
  async (t) => {
    const database = createDatabase(process.env.VECTOR_COMPONENT_TEST_URL!);
    const store = createPromptTemplateStore(database.db);
    const first = await database.db.team.create({
      data: { name: "Synthetic prompt team" },
    });
    const other = await database.db.team.create({
      data: { name: "Other prompt team" },
    });

    t.after(async () => {
      await database.db.promptPromotion.deleteMany({
        where: { teamId: { in: [first.id, other.id] } },
      });
      await database.db.promptProduction.deleteMany({
        where: { teamId: { in: [first.id, other.id] } },
      });
      await database.db.promptVersion.deleteMany({
        where: { teamId: { in: [first.id, other.id] } },
      });
      await database.db.promptTemplate.deleteMany({
        where: { teamId: { in: [first.id, other.id] } },
      });
      await database.db.team.deleteMany({
        where: { id: { in: [first.id, other.id] } },
      });
      await database.close();
    });

    const results = await Promise.all([
      store.create(first.id, { name: "refund", template: "Issue: {{issue}}" }),
      store.create(first.id, {
        name: "refund",
        template: "Different: {{issue}}",
      }),
    ]);

    assert.equal(results.filter((x) => x === "conflict").length, 1);
    assert.equal(await store.get(other.id, "refund"), undefined);
    assert.equal((await store.list(first.id)).items.length, 1);

    const saved = await store.get(first.id, "refund");

    assert.deepEqual(
      await store.create(first.id, {
        name: saved!.name,
        template: saved!.template,
      }),
      saved,
    );
    await assert.rejects(
      database.db
        .$executeRaw`UPDATE prompt_templates SET template = '' WHERE team_id = ${first.id}::uuid`,
    );

    await database.db.team.update({
      where: { id: first.id },
      data: { active: false },
    });

    assert.equal(await store.get(first.id, "refund"), undefined);
    assert.equal(
      await store.create(first.id, { name: "another", template: "Hi" }),
      undefined,
    );
  },
);
