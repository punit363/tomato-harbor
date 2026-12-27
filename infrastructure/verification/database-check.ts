import assert from "node:assert/strict";
import { resolve } from "node:path";
import {
  createDatabase,
  getMockOrderForCustomer,
} from "../../packages/database/src/index.js";
import { root, run } from "./disposable-stores.js";

export const verifyDatabase = async (databaseUrl: string) => {
  const options = {
    cwd: resolve(root, "packages/database"),
    env: { ...process.env, DATABASE_URL: databaseUrl },
  };
  const migrate = ["bun", "--no-env-file", "scripts/migrate.ts"];
  const seed = ["bun", "--no-env-file", "scripts/seed-mock-orders.ts"];

  await run(migrate, options);
  await run([...migrate, "--check"], options);
  await run(migrate, options);

  // This existing suite applies and rolls back its own fixtures in an empty database.
  await run(["bun", "--no-env-file", "test", "./verification/mock-orders"], {
    ...options,
    env: { ...options.env, MOCK_ORDERS_COMPONENT_TEST_URL: databaseUrl },
  });

  assert.deepEqual(JSON.parse(await run(seed, options)).inserted, {
    orders: 7,
    items: 9,
    refunds: 1,
  });

  const client = createDatabase(databaseUrl);

  try {
    const order = {
      orderId: "DEMO-1001",
      customerId: "demo-alex",
    };
    const before = await getMockOrderForCustomer(client.db, order);

    assert.ok(before?.deliveredAt);
    assert.deepEqual(JSON.parse(await run(seed, options)).inserted, {
      orders: 0,
      items: 0,
      refunds: 0,
    });
    assert.deepEqual(await getMockOrderForCustomer(client.db, order), before);
    assert.equal(
      await getMockOrderForCustomer(client.db, {
        ...order,
        customerId: "demo-sam",
      }),
      null,
    );
    assert.equal(await client.db.mockOrder.count(), 7);
    assert.equal(await client.db.mockOrderItem.count(), 9);
    assert.equal(await client.db.mockRefund.count(), 1);
  } finally {
    await client.close();
  }

  console.log(
    "Migrations applied twice with no schema drift. Seeded 7 orders, 9 items and 1 refund; a second seed inserted zero rows.",
  );
};
