import assert from "node:assert/strict";
import { fixture, verify } from "./budget.fixtures.js";

verify(
  "database constraints reject negative amounts, invalid periods and invalid pricing identity",
  async (t) => {
    const f = await fixture();
    const view = await f.store.get(f.team.id);
    const input = f.reservation();

    t.after(() => f.cleanup());

    await assert.rejects(
      f.first.db.teamBudget.create({
        data: { teamId: f.team.id, tokenLimit: -1n },
      }),
    );
    await assert.rejects(
      f.first.db.budgetAccount.create({
        data: {
          teamId: f.team.id,
          periodStart: view!.periodStart,
          heldTokens: -1n,
        },
      }),
    );

    const invalidPeriod = new Date(view!.periodStart);

    invalidPeriod.setUTCDate(2);

    await assert.rejects(
      f.first.db.budgetAccount.create({
        data: { teamId: f.team.id, periodStart: invalidPeriod },
      }),
    );
    await f.first.db.budgetAccount.create({
      data: { teamId: f.team.id, periodStart: view!.periodStart },
    });

    for (const pricingSnapshot of [
      {},
      { version: null },
      { version: "wrong" },
    ]) {
      await assert.rejects(
        f.first.db.budgetReservation.create({
          data: {
            ...input,
            periodStart: view!.periodStart,
            fingerprint: "a".repeat(64),
            pricingSnapshot,
          },
        }),
      );
    }

    assert.equal(
      await f.first.db.budgetReservation.count({
        where: { teamId: f.team.id },
      }),
      0,
    );
  },
);

verify(
  "duplicate settlement and orphan relationships are rejected by PostgreSQL",
  async (t) => {
    const f = await fixture();
    const input = f.reservation();

    t.after(() => f.cleanup());
    await f.store.reserve(input);
    await f.store.settle(f.team.id, input.id, { tokens: 1n, nanorupees: 1n });

    await assert.rejects(
      f.first.db.budgetSettlement.create({
        data: {
          teamId: f.team.id,
          reservationId: input.id,
          tokens: 1n,
          nanorupees: 1n,
          overrun: false,
        },
      }),
    );
    await assert.rejects(
      f.first.db.budgetSettlement.create({
        data: {
          teamId: f.other.id,
          reservationId: input.id,
          tokens: 1n,
          nanorupees: 1n,
          overrun: false,
        },
      }),
    );
    await assert.rejects(f.first.db.team.delete({ where: { id: f.team.id } }));
  },
);

verify(
  "PostgreSQL rejects malformed or contradictory confirmed usage",
  async (t) => {
    const f = await fixture();
    const input = f.reservation();

    t.after(() => f.cleanup());
    await f.store.reserve(input);

    for (const usage of [
      {},
      { inputTokens: "10", cachedInputTokens: "0", outputTokens: "2" },
      { inputTokens: "8", cachedInputTokens: "9", outputTokens: "2" },
      { inputTokens: null, cachedInputTokens: "0", outputTokens: "10" },
      { inputTokens: "private", cachedInputTokens: "0", outputTokens: "10" },
    ]) {
      await assert.rejects(
        f.first.db.budgetSettlement.create({
          data: {
            teamId: f.team.id,
            reservationId: input.id,
            tokens: 10n,
            nanorupees: 1n,
            overrun: false,
            usage,
          },
        }),
      );
    }

    assert.equal(
      await f.first.db.budgetSettlement.count({ where: { teamId: f.team.id } }),
      0,
    );
  },
);
