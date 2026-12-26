import assert from "node:assert/strict";
import {
  fixture,
  verify,
  exhausted,
  conflict,
  stateConflict,
} from "./budget.fixtures.js";

verify(
  "settlement is exactly once, releases the remainder, and replay must match",
  async (t) => {
    const f = await fixture();
    const input = f.reservation();
    const actual = { tokens: 4n, nanorupees: 3n };

    t.after(() => f.cleanup());
    await f.store.reserve(input);

    const results = await Promise.all([
      f.store.settle(f.team.id, input.id, actual),
      f.replica.settle(f.team.id, input.id, actual),
    ]);

    assert.ok(results.every((result) => result.state === "settled"));
    assert.deepEqual((await f.store.get(f.team.id))?.spent, actual);
    assert.deepEqual((await f.store.get(f.team.id))?.held, {
      tokens: 0n,
      nanorupees: 0n,
    });
    assert.equal(
      await f.first.db.budgetSettlement.count({ where: { teamId: f.team.id } }),
      1,
    );
    await assert.rejects(
      f.store.settle(f.team.id, input.id, { ...actual, tokens: 5n }),
      conflict,
    );

    // Replayed admission cannot recreate a settled hold.
    assert.equal((await f.store.reserve(input)).state, "settled");
    assert.equal((await f.store.get(f.team.id))?.held.tokens, 0n);
  },
);

verify(
  "uncertain usage stays held, survives a new client, and needs explicit reconciliation",
  async (t) => {
    const f = await fixture();
    const input = f.reservation();

    t.after(() => f.cleanup());
    await f.store.reserve(input);
    await f.store.markUncertain(f.team.id, input.id);

    assert.equal(
      (await f.replica.find(f.team.id, input.id))?.state,
      "uncertain",
    );
    assert.equal((await f.replica.get(f.team.id))?.held.tokens, 10n);
    await assert.rejects(f.replica.release(f.team.id, input.id), stateConflict);
    await f.replica.settle(f.team.id, input.id, { tokens: 3n, nanorupees: 2n });

    assert.equal((await f.store.get(f.team.id))?.held.tokens, 0n);
    assert.equal((await f.store.get(f.team.id))?.spent.tokens, 3n);
  },
);

verify(
  "safe release is idempotent and mutually exclusive with settlement",
  async (t) => {
    const f = await fixture();
    const input = f.reservation();

    t.after(() => f.cleanup());
    await f.store.reserve(input);
    await Promise.all([
      f.store.release(f.team.id, input.id),
      f.replica.release(f.team.id, input.id),
    ]);

    assert.equal((await f.store.get(f.team.id))?.held.tokens, 0n);
    assert.equal((await f.store.reserve(input)).state, "released");
    await assert.rejects(
      f.store.settle(f.team.id, input.id, { tokens: 1n, nanorupees: 1n }),
      stateConflict,
    );
  },
);

verify(
  "actual overrun is recorded truthfully and blocks new reservations at the limit",
  async (t) => {
    const f = await fixture();
    const input = f.reservation();

    t.after(() => f.cleanup());
    await f.store.configure(f.team.id, { tokens: 15n, nanorupees: 15n });
    await f.store.reserve(input);

    const result = await f.store.settle(f.team.id, input.id, {
      tokens: 20n,
      nanorupees: 21n,
    });

    assert.equal(result.settlement?.overrun, true);
    assert.equal((await f.store.get(f.team.id))?.spent.tokens, 20n);
    assert.equal((await f.store.get(f.team.id))?.available.tokens, 0n);
    await assert.rejects(f.store.reserve(f.reservation()), exhausted);
  },
);

verify(
  "inactive teams cannot reserve or reconfigure but in-flight usage still settles",
  async (t) => {
    const f = await fixture();
    const input = f.reservation();

    t.after(() => f.cleanup());
    await f.store.reserve(input);
    await f.first.db.team.update({
      where: { id: f.team.id },
      data: { active: false },
    });

    assert.equal(
      await f.store.configure(f.team.id, { tokens: null, nanorupees: null }),
      undefined,
    );
    await assert.rejects(f.store.reserve(f.reservation()));

    assert.equal(
      (
        await f.store.settle(f.team.id, input.id, {
          tokens: 3n,
          nanorupees: 3n,
        })
      ).state,
      "settled",
    );
  },
);

verify(
  "prior-month holds settle in their original account without spending the new month",
  async (t) => {
    const f = await fixture();
    const input = f.reservation();
    const current = await f.store.get(f.team.id);
    const previous = new Date(current!.periodStart);

    previous.setUTCMonth(previous.getUTCMonth() - 1);
    t.after(() => f.cleanup());

    await f.first.db.budgetAccount.create({
      data: {
        teamId: f.team.id,
        periodStart: previous,
        heldTokens: 10n,
        heldNanorupees: 10n,
      },
    });
    await f.first.db.budgetReservation.create({
      data: { ...input, periodStart: previous, fingerprint: "a".repeat(64) },
    });

    assert.equal((await f.store.get(f.team.id))?.held.tokens, 0n);
    await f.store.settle(f.team.id, input.id, { tokens: 7n, nanorupees: 6n });

    const old = await f.first.db.budgetAccount.findUnique({
      where: {
        teamId_periodStart: { teamId: f.team.id, periodStart: previous },
      },
    });

    assert.equal(old?.spentTokens, 7n);
    assert.equal(old?.heldTokens, 0n);
    assert.equal((await f.store.get(f.team.id))?.spent.tokens, 0n);
  },
);

verify(
  "a failed settlement rolls back its ledger insert and keeps the original hold",
  async (t) => {
    const f = await fixture();
    const input = f.reservation();

    t.after(() => f.cleanup());
    await f.store.reserve(input);

    const reservation = await f.store.find(f.team.id, input.id);

    // Force only this fixture's account to the storage boundary to fail after insert.
    await f.first.db.budgetAccount.update({
      where: {
        teamId_periodStart: {
          teamId: f.team.id,
          periodStart: reservation!.periodStart,
        },
      },
      data: { spentTokens: 9223372036854775807n },
    });
    await assert.rejects(
      f.store.settle(f.team.id, input.id, { tokens: 1n, nanorupees: 1n }),
    );

    assert.equal(
      await f.first.db.budgetSettlement.count({ where: { teamId: f.team.id } }),
      0,
    );
    assert.equal((await f.store.find(f.team.id, input.id))?.state, "reserved");
    assert.equal((await f.store.get(f.team.id))?.held.tokens, 10n);
  },
);

verify(
  "confirmed input/cache/output usage is durable and participates in replay protection",
  async (t) => {
    const f = await fixture();
    const input = f.reservation(20n, 20n);
    const actual = {
      tokens: 12n,
      nanorupees: 8n,
      usage: { inputTokens: 10n, cachedInputTokens: 2n, outputTokens: 2n },
    };

    t.after(() => f.cleanup());
    await f.store.reserve(input);
    await f.store.settle(f.team.id, input.id, actual);

    assert.deepEqual(
      (await f.replica.find(f.team.id, input.id))?.settlement?.usage,
      actual.usage,
    );
    assert.equal(
      (await f.replica.settle(f.team.id, input.id, actual)).state,
      "settled",
    );
    await assert.rejects(
      f.store.settle(f.team.id, input.id, {
        ...actual,
        usage: { ...actual.usage, cachedInputTokens: 3n },
      }),
      conflict,
    );
  },
);
