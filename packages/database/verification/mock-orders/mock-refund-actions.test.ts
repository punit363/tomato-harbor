import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase, createMockRefundActions } from "../../src/index.js";

const url = process.env.MOCK_ORDERS_COMPONENT_TEST_URL;
const verify = url ? test : test.skip;

const fixture = async () => {
  const database = createDatabase(url!);
  const orderId = "DEMO-" + randomUUID().slice(0, 12);
  const customerId = "demo-" + randomUUID();
  const sessionId = randomUUID();

  try {
    await database.db.mockOrder.create({
      data: {
        id: orderId,
        customerId,
        status: "pending",
        totalPaise: 40000,
        placedAt: new Date(),
      },
    });
  } catch (error) {
    await database.close();
    throw error;
  }

  const cleanup = async () => {
    try {
      await database.db.mockEscalation.deleteMany({ where: { customerId } });
      await database.db.mockRefund.deleteMany({ where: { orderId } });
      await database.db.mockOrder.delete({ where: { id: orderId } });
    } finally {
      await database.close();
    }
  };

  return {
    database,
    actions: createMockRefundActions(database.db),
    orderId,
    customerId,
    sessionId,
    cleanup,
  };
};

verify(
  "a stale, foreign, or oversized request cannot create a refund and concurrent approved attempts settle once",
  async (t) => {
    const f = await fixture();

    t.after(f.cleanup);

    const input = {
      orderId: f.orderId,
      customerId: f.customerId,
      amountPaise: 15000,
    };
    const approved = { ...input, isStillEligible: () => true };

    assert.deepEqual(
      await f.actions.issueRefund({ ...approved, customerId: "foreign" }),
      { status: "order_not_found" },
    );
    assert.deepEqual(
      await f.actions.issueRefund({ ...approved, amountPaise: 40001 }),
      { status: "eligibility_changed" },
    );
    assert.deepEqual(
      await f.actions.issueRefund({ ...input, isStillEligible: () => false }),
      { status: "eligibility_changed" },
    );
    assert.equal(
      await f.database.db.mockRefund.count({ where: { orderId: f.orderId } }),
      0,
    );

    const attempts = await Promise.all(
      Array.from({ length: 6 }, () => f.actions.issueRefund(approved)),
    );

    assert.equal(
      attempts.filter((attempt) => attempt.status === "issued").length,
      1,
    );
    assert.equal(
      attempts.filter((attempt) => attempt.status === "already_refunded")
        .length,
      5,
    );
    assert.equal(
      await f.database.db.mockRefund.count({ where: { orderId: f.orderId } }),
      1,
    );
    assert.equal((await f.actions.getOrder(input))?.refund?.amountPaise, 15000);
  },
);

verify(
  "mock escalations check order ownership and deduplicate concurrent requests in one session",
  async (t) => {
    const f = await fixture();

    t.after(f.cleanup);

    const input = {
      orderId: f.orderId,
      customerId: f.customerId,
      sessionId: f.sessionId,
      reason: "manual_review" as const,
    };

    assert.deepEqual(
      await f.actions.escalate({ ...input, customerId: "foreign" }),
      { status: "order_not_found" },
    );

    const calls = await Promise.all([
      f.actions.escalate(input),
      f.actions.escalate(input),
    ]);
    const saved = await f.database.db.mockEscalation.findMany({
      where: { customerId: f.customerId, sessionId: f.sessionId },
    });

    assert.equal(calls.filter((call) => call.status === "escalated").length, 1);
    assert.equal(
      calls.filter((call) => call.status === "already_escalated").length,
      1,
    );
    assert.equal(saved.length, 1);
    assert.equal(saved[0]?.orderId, f.orderId);
  },
);
