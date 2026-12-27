import type {
  MockOrderStatus,
  Prisma,
} from "../src/generated/prisma/client.js";

type Item = { title: string; quantity: number; unitPricePaise: number };
type Order = {
  id: string;
  customerId: string;
  status: MockOrderStatus;
  deliveredHoursAgo?: number;
  cancelledBeforeDispatch?: boolean;
  items: Item[];
  refund?: { id: string; amountPaise: number };
};

const fixtures: Order[] = [
  {
    id: "DEMO-1001",
    customerId: "demo-alex",
    status: "delivered",
    deliveredHoursAgo: 2,
    items: [
      { title: "Paneer wrap", quantity: 2, unitPricePaise: 14900 },
      { title: "Lemon rice", quantity: 1, unitPricePaise: 10100 },
    ],
  },
  {
    id: "DEMO-1002",
    customerId: "demo-alex",
    status: "cancelled",
    cancelledBeforeDispatch: true,
    items: [{ title: "Veg thali", quantity: 1, unitPricePaise: 24900 }],
  },
  {
    id: "DEMO-1003",
    customerId: "demo-alex",
    status: "pending",
    items: [{ title: "Burrito bowl", quantity: 1, unitPricePaise: 32900 }],
  },
  {
    id: "DEMO-1004",
    customerId: "demo-alex",
    status: "delivered",
    deliveredHoursAgo: 6,
    items: [
      { title: "Mushroom pizza", quantity: 1, unitPricePaise: 36000 },
      { title: "Garlic bread", quantity: 1, unitPricePaise: 12900 },
    ],
    refund: { id: "DEMO-REF-1004", amountPaise: 12900 },
  },
  {
    id: "DEMO-1005",
    customerId: "demo-sam",
    status: "delivered",
    deliveredHoursAgo: 3,
    items: [{ title: "Idli and sambar", quantity: 1, unitPricePaise: 17900 }],
  },
  {
    id: "DEMO-1006",
    customerId: "demo-alex",
    status: "delivered",
    deliveredHoursAgo: 30,
    items: [{ title: "Chana masala", quantity: 1, unitPricePaise: 21900 }],
  },
  {
    id: "DEMO-1007",
    customerId: "demo-alex",
    status: "cancelled",
    items: [{ title: "Masala dosa", quantity: 1, unitPricePaise: 18900 }],
  },
];

const hoursBefore = (now: Date, hours: number) =>
  new Date(now.getTime() - hours * 3_600_000);

export const insertMockOrderFixtures = async (
  tx: Prisma.TransactionClient,
  now: Date,
) => {
  const created = await tx.mockOrder.createManyAndReturn({
    data: fixtures.map((order) => ({
      id: order.id,
      customerId: order.customerId,
      status: order.status,
      totalPaise: order.items.reduce(
        (sum, item) => sum + item.quantity * item.unitPricePaise,
        0,
      ),
      placedAt: hoursBefore(now, (order.deliveredHoursAgo ?? 0) + 1),
      deliveredAt:
        order.deliveredHoursAgo === undefined
          ? null
          : hoursBefore(now, order.deliveredHoursAgo),
      cancelledBeforeDispatch: order.cancelledBeforeDispatch ?? false,
    })),
    select: { id: true },
    skipDuplicates: true,
  });

  if (!created.length) return { orders: 0, items: 0, refunds: 0 };

  const ids = new Set(created.map((order) => order.id));
  const newOrders = fixtures.filter((order) => ids.has(order.id));
  const items = newOrders.flatMap((order) =>
    order.items.map((item, index) => ({
      ...item,
      orderId: order.id,
      lineId: index + 1,
    })),
  );
  const refunds = newOrders.flatMap((order) =>
    order.refund
      ? [{ ...order.refund, orderId: order.id, createdAt: hoursBefore(now, 1) }]
      : [],
  );

  await tx.mockOrderItem.createMany({ data: items });

  if (refunds.length) {
    await tx.mockRefund.createMany({ data: refunds });
  }

  return {
    orders: created.length,
    items: items.length,
    refunds: refunds.length,
  };
};
