import { randomBytes } from "node:crypto";
import type { PrismaClient } from "../generated/prisma/client.js";
import { getMockOrderForCustomer } from "./mock-order.store.js";

export type OwnedMockOrder = NonNullable<
  Awaited<ReturnType<typeof getMockOrderForCustomer>>
>;
type OrderScope = { orderId: string; customerId: string };
type RefundRequest = OrderScope & {
  amountPaise: number;
  isStillEligible: (current: OwnedMockOrder) => boolean;
};
type EscalationRequest = {
  customerId: string;
  sessionId: string;
  orderId?: string;
  reason: "manual_review" | "customer_request" | "insufficient_information";
};

const referenceId = () => randomBytes(16).toString("hex");

export const createMockRefundActions = (db: PrismaClient) => ({
  getOrder: async (scope: OrderScope) => getMockOrderForCustomer(db, scope),

  issueRefund: ({
    orderId,
    customerId,
    amountPaise,
    isStillEligible,
  }: RefundRequest) =>
    db.$transaction(async (tx) => {
      const orderRows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM mock_orders
        WHERE id = ${orderId} AND customer_id = ${customerId}
        FOR UPDATE
      `;

      if (!orderRows.length) return { status: "order_not_found" as const };

      await tx.$queryRaw`
        SELECT line_id FROM mock_order_items WHERE order_id = ${orderId} FOR SHARE
      `;

      const order = await getMockOrderForCustomer(tx, { orderId, customerId });

      if (!order) return { status: "order_not_found" as const };

      if (order.refund) {
        return { status: "already_refunded" as const, refund: order.refund };
      }

      if (
        !Number.isSafeInteger(amountPaise) ||
        amountPaise < 1 ||
        amountPaise > order.totalPaise ||
        !isStillEligible(order)
      ) {
        return { status: "eligibility_changed" as const };
      }

      const refund = await tx.mockRefund.create({
        data: { id: referenceId(), orderId, amountPaise },
        select: { id: true, amountPaise: true, createdAt: true },
      });

      return { status: "issued" as const, refund };
    }),

  escalate: ({ orderId, customerId, sessionId, reason }: EscalationRequest) =>
    db.$transaction(async (tx) => {
      if (orderId) {
        const ownedOrders = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM mock_orders
          WHERE id = ${orderId} AND customer_id = ${customerId}
          FOR SHARE
        `;

        if (!ownedOrders.length) return { status: "order_not_found" as const };
      }

      const [created] = await tx.mockEscalation.createManyAndReturn({
        data: { id: referenceId(), customerId, sessionId, orderId, reason },
        select: { id: true, createdAt: true },
        skipDuplicates: true,
      });

      if (created) return { status: "escalated" as const, ticket: created };

      const ticket = await tx.mockEscalation.findUniqueOrThrow({
        where: { customerId_sessionId: { customerId, sessionId } },
        select: { id: true, createdAt: true },
      });

      return { status: "already_escalated" as const, ticket };
    }),
});

export type MockRefundActions = ReturnType<typeof createMockRefundActions>;
