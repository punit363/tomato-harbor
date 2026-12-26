import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createTopicPolicyStore, TopicPolicyError } from "../../src/index.js";
import { fixture, verify } from "./routing.fixtures.js";

const topics = () => [
  { id: "gambling", phrases: ["  SPORTS\nBETTING  ", "सट्टेबाजी"] },
];

verify(
  "topic policies persist normalized complete configurations and stay isolated by active team",
  async (t) => {
    const f = await fixture();
    const store = createTopicPolicyStore(f.database.db);
    const replica = createTopicPolicyStore(f.replica.db);

    t.after(() => f.cleanup());

    assert.deepEqual(await store.get(f.team.id), {
      teamId: f.team.id,
      revision: 0,
      topics: [],
      updatedAt: null,
    });

    const saved = await store.configure(f.team.id, 0, topics());

    assert.equal(saved?.revision, 1);
    assert.deepEqual(saved?.topics[0]?.phrases, [
      "sports betting",
      "सट्टेबाजी",
    ]);
    assert.deepEqual(await replica.get(f.team.id), saved);
    assert.equal((await replica.get(f.other.id))?.revision, 0);

    const cleared = await replica.configure(f.team.id, 1, []);

    assert.equal(cleared?.revision, 2);
    assert.deepEqual((await store.get(f.team.id))?.topics, []);
  },
);

verify(
  "concurrent topic writers cannot silently overwrite the same policy revision",
  async (t) => {
    const f = await fixture();
    const first = createTopicPolicyStore(f.database.db);
    const second = createTopicPolicyStore(f.replica.db);

    t.after(() => f.cleanup());

    const results = await Promise.allSettled([
      first.configure(f.team.id, 0, topics()),
      second.configure(f.team.id, 0, []),
    ]);
    const conflict = results.find((result) => result.status === "rejected");

    assert.equal(
      results.filter((result) => result.status === "fulfilled").length,
      1,
    );
    assert.ok(
      conflict?.status === "rejected" &&
        conflict.reason instanceof TopicPolicyError &&
        conflict.reason.code === "topics_revision_conflict",
    );
    assert.equal((await first.get(f.team.id))?.revision, 1);
  },
);

verify(
  "missing/inactive teams, invalid input and stale revisions cannot write policy",
  async (t) => {
    const f = await fixture();
    const store = createTopicPolicyStore(f.database.db);

    t.after(() => f.cleanup());

    assert.equal(await store.configure(randomUUID(), 0, topics()), undefined);
    await assert.rejects(store.configure(f.team.id, -1, topics()));
    await assert.rejects(
      store.configure(f.team.id, 0, [
        { id: "invalid", phrases: ["bet", "BET"] },
      ]),
    );
    await store.configure(f.team.id, 0, topics());
    await assert.rejects(
      store.configure(f.team.id, 0, []),
      (error) =>
        error instanceof TopicPolicyError &&
        error.code === "topics_revision_conflict",
    );
    await f.database.db.team.update({
      where: { id: f.team.id },
      data: { active: false },
    });

    assert.equal(await store.get(f.team.id), undefined);
    assert.equal(await store.configure(f.team.id, 1, []), undefined);
  },
);

verify(
  "database shape/revision invariants and service revalidation prevent corrupt policy reads",
  async (t) => {
    const f = await fixture();
    const store = createTopicPolicyStore(f.database.db);

    t.after(() => f.cleanup());

    await assert.rejects(
      f.database.db.teamTopicPolicy.create({
        data: {
          teamId: f.team.id,
          revision: 0,
          config: { schemaVersion: 1, topics: [] },
        },
      }),
    );
    await assert.rejects(
      f.database.db.teamTopicPolicy.create({
        data: { teamId: f.team.id, revision: 1, config: {} },
      }),
    );
    await store.configure(f.team.id, 0, topics());
    await f.database.db.teamTopicPolicy.update({
      where: { teamId: f.team.id },
      data: {
        config: {
          schemaVersion: 1,
          topics: [{ id: "malformed", phrases: [] }],
        },
      },
    });

    await assert.rejects(store.get(f.team.id));
  },
);

verify(
  "Unicode policy phrases remain identical across persistence and repeated validation",
  async (t) => {
    const f = await fixture();
    const store = createTopicPolicyStore(f.database.db);
    const replica = createTopicPolicyStore(f.replica.db);

    t.after(() => f.cleanup());

    const saved = await store.configure(f.team.id, 0, [
      { id: "unicode", phrases: ["J\u030c", "\u03aa\u0301"] },
    ]);
    const reread = await replica.get(f.team.id);
    const row = await f.database.db.teamTopicPolicy.findUniqueOrThrow({
      where: { teamId: f.team.id },
    });

    assert.deepEqual(saved?.topics[0]?.phrases, ["\u01f0", "\u0390"]);
    assert.deepEqual(reread, saved);
    assert.deepEqual(row.config, { schemaVersion: 1, topics: saved?.topics });
  },
);
