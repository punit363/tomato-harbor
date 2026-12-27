import assert from "node:assert/strict";
import { test } from "node:test";
import { createDatabase, getMockOrderForCustomer } from "../../src/index.js";
import { insertMockOrderFixtures } from "../../scripts/mock-order-fixtures.js";
import type { Prisma } from "../../src/generated/prisma/client.js";

const url = process.env.MOCK_ORDERS_COMPONENT_TEST_URL;
const verify = url ? test : test.skip;
const now = new Date("2026-12-26T12:00:00.000Z");

const withRollback = async (
  check: (tx: Prisma.TransactionClient) => Promise<void>,
) => {
  const database = createDatabase(url!);
  const rollback = new Error("Rollback mock order fixture");

  try {
    await assert.rejects(
      database.db.$transaction(async (tx) => {
        await check(tx);
        throw rollback;
      }),
      (error) => error === rollback,
    );
  } finally {
    await database.close();
  }
};

const lookup = (
  tx: Prisma.TransactionClient,
  orderId: string,
  customerId = "demo-alex",
) => getMockOrderForCustomer(tx, { orderId, customerId });

verify(
  "seed covers refund scenarios and owner-scoped reads return no foreign order",
  async () => {
    await withRollback(async (tx) => {
      assert.deepEqual(await insertMockOrderFixtures(tx, now), {
        orders: 7,
        items: 9,
        refunds: 1,
      });

      const delivered = await lookup(tx, "DEMO-1001");
      const earlyCancellation = await lookup(tx, "DEMO-1002");
      const pending = await lookup(tx, "DEMO-1003");
      const previousRefund = await lookup(tx, "DEMO-1004");
      const foreign = await lookup(tx, "DEMO-1005");
      const oldDelivery = await lookup(tx, "DEMO-1006");
      const lateCancellation = await lookup(tx, "DEMO-1007");

      assert.equal(delivered?.status, "delivered");
      assert.equal(delivered.totalPaise, 39900);
      assert.deepEqual(
        delivered.items.map((item) => item.lineId),
        [1, 2],
      );
      assert.equal(
        delivered.deliveredAt?.toISOString(),
        "2026-12-26T10:00:00.000Z",
      );
      assert.equal(earlyCancellation?.cancelledBeforeDispatch, true);
      assert.equal(pending?.status, "pending");
      assert.equal(previousRefund?.refund?.amountPaise, 12900);
      assert.equal(foreign, null);
      assert.equal(
        (await lookup(tx, "DEMO-1005", "demo-sam"))?.id,
        "DEMO-1005",
      );
      assert.equal(await lookup(tx, "DEMO-missing"), null);
      assert.equal(
        oldDelivery?.deliveredAt?.toISOString(),
        "2026-12-25T06:00:00.000Z",
      );
      assert.equal(lateCancellation?.cancelledBeforeDispatch, false);

      await tx.mockRefund.create({
        data: {
          id: "DEMO-TEST-REFUND",
          orderId: "DEMO-1001",
          amountPaise: 14900,
          createdAt: now,
        },
      });

      const later = new Date("2026-12-30T12:00:00.000Z");

      assert.deepEqual(await insertMockOrderFixtures(tx, later), {
        orders: 0,
        items: 0,
        refunds: 0,
      });
      assert.deepEqual(
        (await lookup(tx, "DEMO-1001"))?.deliveredAt,
        delivered.deliveredAt,
      );
      assert.equal((await lookup(tx, "DEMO-1001"))?.refund?.amountPaise, 14900);
    });
  },
);

verify(
  "seed never attaches children to an already-existing order ID",
  async () => {
    await withRollback(async (tx) => {
      await tx.mockOrder.create({
        data: {
          id: "DEMO-1004",
          customerId: "demo-other",
          status: "pending",
          totalPaise: 100,
          placedAt: now,
        },
      });

      assert.deepEqual(await insertMockOrderFixtures(tx, now), {
        orders: 6,
        items: 7,
        refunds: 0,
      });
      assert.equal(await lookup(tx, "DEMO-1004"), null);
      assert.deepEqual(
        (await lookup(tx, "DEMO-1004", "demo-other"))?.items,
        [],
      );
      assert.equal((await lookup(tx, "DEMO-1004", "demo-other"))?.refund, null);
    });
  },
);

verify(
  "PostgreSQL rejects a second refund for an order and an orphan item",
  async () => {
    await withRollback(async (tx) => {
      await insertMockOrderFixtures(tx, now);

      await assert.rejects(
        tx.mockRefund.create({
          data: {
            id: "DEMO-TEST-DUPLICATE",
            orderId: "DEMO-1004",
            amountPaise: 100,
          },
        }),
        { code: "P2002" },
      );
    });

    await withRollback(async (tx) => {
      await assert.rejects(
        tx.mockOrderItem.create({
          data: {
            orderId: "DEMO-missing",
            lineId: 1,
            title: "Fixture",
            quantity: 1,
            unitPricePaise: 100,
          },
        }),
        { code: "P2003" },
      );
    });
  },
);

verify(
  "PostgreSQL rejects nonpositive order totals and impossible delivery timestamps",
  async () => {
    const base = { id: "DEMO-INVALID", customerId: "demo-alex", placedAt: now };

    for (const data of [
      { ...base, status: "pending" as const, totalPaise: 0 },
      { ...base, status: "delivered" as const, totalPaise: 100 },
      {
        ...base,
        status: "pending" as const,
        totalPaise: 100,
        deliveredAt: now,
      },
    ]) {
      await withRollback(async (tx) => {
        await assert.rejects(tx.mockOrder.create({ data }));
      });
    }
  },
);
