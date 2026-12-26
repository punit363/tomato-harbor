import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { RoutingPolicyError } from "../../src/index.js";
import { config, fixture, verify } from "./routing.fixtures.js";

verify(
  "team configuration persists atomically across clients and cannot change another team's policy",
  async (t) => {
    const f = await fixture();
    const input = config();

    input.routes.push({
      name: "refunds",
      policy: { ...input.defaultPolicy, strategy: "cheapest" },
    });
    t.after(() => f.cleanup());

    assert.deepEqual(await f.store.get(f.team.id), {
      teamId: f.team.id,
      revision: 0,
      config: null,
      updatedAt: null,
    });

    const saved = await f.store.configure(f.team.id, 0, input);
    const loaded = await f.second.get(f.team.id);

    assert.equal(saved?.revision, 1);
    assert.deepEqual(loaded, saved);
    assert.deepEqual(loaded?.config, input);
    assert.equal((await f.store.get(f.other.id))?.revision, 0);

    const replacement = await f.second.configure(f.team.id, 1, config());

    assert.equal(replacement?.revision, 2);
    assert.equal(replacement?.config?.routes.length, 0);
    assert.equal((await f.store.get(f.team.id))?.config?.routes.length, 0);
  },
);

verify(
  "concurrent writers with the same revision produce exactly one complete update and one conflict",
  async (t) => {
    const f = await fixture();
    const first = config();
    const second = config();

    second.defaultPolicy.strategy = "cheapest";
    second.routes.push({ name: "support", policy: second.defaultPolicy });
    t.after(() => f.cleanup());

    const outcomes = await Promise.allSettled([
      f.store.configure(f.team.id, 0, first),
      f.second.configure(f.team.id, 0, second),
    ]);
    const rejected = outcomes.find((outcome) => outcome.status === "rejected");
    const saved = await f.store.get(f.team.id);

    assert.equal(
      outcomes.filter((outcome) => outcome.status === "fulfilled").length,
      1,
    );
    assert.ok(
      rejected?.status === "rejected" &&
        rejected.reason instanceof RoutingPolicyError &&
        rejected.reason.code === "routing_revision_conflict",
    );
    assert.equal(saved?.revision, 1);
    assert.ok(
      JSON.stringify(saved?.config) === JSON.stringify(first) ||
        JSON.stringify(saved?.config) === JSON.stringify(second),
    );
  },
);

verify(
  "missing/inactive teams and stale revisions cannot create or overwrite configuration",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    assert.equal(await f.store.get(randomUUID()), undefined);
    assert.equal(await f.store.configure(randomUUID(), 0, config()), undefined);
    await f.store.configure(f.team.id, 0, config());

    await assert.rejects(
      f.store.configure(f.team.id, 0, config()),
      (error) =>
        error instanceof RoutingPolicyError &&
        error.code === "routing_revision_conflict",
    );
    await f.database.db.team.update({
      where: { id: f.team.id },
      data: { active: false },
    });

    assert.equal(await f.second.get(f.team.id), undefined);
    assert.equal(await f.second.configure(f.team.id, 1, config()), undefined);
    assert.equal(
      (
        await f.database.db.teamRoutingPolicy.findUnique({
          where: { teamId: f.team.id },
        })
      )?.revision,
      1,
    );
  },
);

verify(
  "store and database invariants reject malformed configuration and invalid revisions",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    await assert.rejects(f.store.configure(f.team.id, -1, config()));
    await assert.rejects(f.store.configure(f.team.id, 1.5, config()));
    await assert.rejects(
      f.store.configure(f.team.id, 0, {
        ...config(),
        schemaVersion: 2,
      } as unknown as ReturnType<typeof config>),
    );
    await assert.rejects(f.store.get("private@example.com"));
    await assert.rejects(
      f.database.db.teamRoutingPolicy.create({
        data: { teamId: f.team.id, revision: 0, config: config() },
      }),
    );
    await assert.rejects(
      f.database.db.teamRoutingPolicy.create({
        data: { teamId: f.team.id, revision: 1, config: {} },
      }),
    );

    assert.equal(
      await f.database.db.teamRoutingPolicy.count({
        where: { teamId: f.team.id },
      }),
      0,
    );
  },
);
