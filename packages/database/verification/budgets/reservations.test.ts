import assert from "node:assert/strict";
import { fixture, verify, exhausted, conflict } from "./budget.fixtures.js";

verify(
  "independent database clients cannot reserve the same team allowance twice",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());
    await f.store.configure(f.team.id, { tokens: 50n, nanorupees: 50n });

    const results = await Promise.allSettled(
      Array.from({ length: 12 }, (_, index) =>
        (index % 2 ? f.store : f.replica).reserve(f.reservation()),
      ),
    );

    assert.equal(
      results.filter((result) => result.status === "fulfilled").length,
      5,
    );

    for (const result of results) {
      if (result.status === "rejected") assert.ok(exhausted(result.reason));
    }

    const view = await f.store.get(f.team.id);

    assert.deepEqual(view?.held, { tokens: 50n, nanorupees: 50n });
    assert.deepEqual(view?.available, { tokens: 0n, nanorupees: 0n });
    assert.equal(
      await f.first.db.budgetReservation.count({
        where: { teamId: f.team.id },
      }),
      5,
    );
  },
);

verify(
  "concurrent identical reservations are idempotent while changed replay rejects",
  async (t) => {
    const f = await fixture();
    const input = f.reservation();

    t.after(() => f.cleanup());

    const results = await Promise.all([
      f.store.reserve(input),
      f.replica.reserve(input),
    ]);

    assert.equal(results[0].id, results[1].id);
    assert.deepEqual((await f.store.get(f.team.id))?.held, {
      tokens: 10n,
      nanorupees: 10n,
    });
    await assert.rejects(f.store.reserve({ ...input, tokens: 11n }), conflict);
    await assert.rejects(
      f.store.reserve({
        ...input,
        pricingSnapshot: { ...input.pricingSnapshot, source: "different" },
      }),
      conflict,
    );
  },
);

verify(
  "token and monetary limits are independent; null is unlimited and zero blocks even zero-sized admission",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    for (const limits of [
      { tokens: 0n, nanorupees: null },
      { tokens: null, nanorupees: 0n },
    ]) {
      await f.store.configure(f.team.id, limits);
      await assert.rejects(f.store.reserve(f.reservation(0n, 0n)), exhausted);
    }

    await f.store.configure(f.team.id, { tokens: 5n, nanorupees: null });
    await assert.rejects(f.store.reserve(f.reservation(6n, 1n)), exhausted);
    await f.store.configure(f.team.id, { tokens: null, nanorupees: 5n });
    await assert.rejects(f.store.reserve(f.reservation(1n, 6n)), exhausted);
    await f.store.configure(f.team.id, { tokens: null, nanorupees: null });

    assert.equal(
      (await f.store.reserve(f.reservation(1000n, 1000n))).state,
      "reserved",
    );
  },
);

verify(
  "same reservation ID in another team is isolated and cannot expose or settle the first",
  async (t) => {
    const f = await fixture();
    const input = f.reservation();

    t.after(() => f.cleanup());
    await f.store.reserve(input);

    assert.equal(await f.store.find(f.other.id, input.id), undefined);
    await assert.rejects(
      f.store.settle(f.other.id, input.id, { tokens: 1n, nanorupees: 1n }),
    );

    const other = await f.store.reserve({
      ...input,
      teamId: f.other.id,
      tokens: 3n,
    });

    assert.equal(other.teamId, f.other.id);
    assert.equal(other.tokens, 3n);
    assert.equal((await f.store.get(f.team.id))?.held.tokens, 10n);
  },
);

verify(
  "changing limits retains existing holds and does not reset spent usage",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    const first = await f.store.reserve(f.reservation());
    const second = await f.store.reserve(f.reservation());

    await f.store.settle(f.team.id, first.id, { tokens: 5n, nanorupees: 5n });

    const updated = await f.store.configure(f.team.id, {
      tokens: 12n,
      nanorupees: 12n,
    });

    assert.equal(updated?.spent.tokens, 5n);
    assert.equal(updated?.held.tokens, 10n);
    assert.equal(updated?.available.tokens, 0n);
    await assert.rejects(f.store.reserve(f.reservation(0n, 0n)), exhausted);
    await f.store.release(f.team.id, second.id);

    assert.equal((await f.store.get(f.team.id))?.available.tokens, 7n);
  },
);
