import type { Prisma } from "../generated/prisma/client.js";

export const getMockOrderForCustomer = (
  db: Pick<Prisma.TransactionClient, "mockOrder">,
  { customerId, orderId }: { customerId: string; orderId: string },
) =>
  db.mockOrder.findUnique({
    where: { id: orderId, customerId },
    select: {
      id: true,
      status: true,
      totalPaise: true,
      placedAt: true,
      deliveredAt: true,
      cancelledBeforeDispatch: true,
      items: {
        orderBy: { lineId: "asc" },
        select: {
          lineId: true,
          title: true,
          quantity: true,
          unitPricePaise: true,
        },
      },
      refund: { select: { id: true, amountPaise: true, createdAt: true } },
    },
  });
