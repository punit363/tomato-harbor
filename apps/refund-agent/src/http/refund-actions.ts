import type { MockRefundActions, OwnedMockOrder } from "@tomato/database";
import {
  sameConfirmation,
  sessionView,
  type Confirmation,
  type RefundSession,
} from "./refund-sessions.js";

export const recordMessage = async (
  session: RefundSession,
  text: string,
  signal: AbortSignal,
) => {
  if (session.conversation.remainingTurns() === 0) {
    return { outcome: "turn_limit", session: sessionView(session) };
  }

  const result = await session.conversation.send(text, signal);

  if (
    result.status !== "invalid_input" &&
    result.status !== "conversation_unavailable"
  ) {
    session.messages.push({ role: "customer", text });
  }

  if (result.status === "answered")
    session.messages.push({ role: "assistant", text: result.reply });

  session.requestIds.push(...result.requestIds);
  session.tools.push(...result.toolEvents);

  return { outcome: result.status, session: sessionView(session) };
};

export const confirmRefund = async (
  session: RefundSession,
  submitted: Confirmation,
  actions: Pick<MockRefundActions, "getOrder">,
) => {
  const previous = session.receipts.get(submitted.proposalId);

  if (previous && !sameConfirmation(submitted, previous.submitted))
    return undefined;

  if (previous?.result) return { result: previous.result, replayed: true };

  const quote = session.refund.pendingQuote();

  if (!quote || !sameConfirmation(submitted, quote)) {
    if (!previous) return undefined;

    const order = await actions.getOrder({
      customerId: session.customerId,
      orderId: submitted.orderId,
    });

    if (!order?.refund) return undefined;

    previous.result = {
      ok: true,
      data: { status: "already_refunded", refund: order.refund },
    };

    return { result: previous.result, replayed: true };
  }

  const receipt: NonNullable<typeof previous> = previous ?? { submitted };

  session.receipts.set(submitted.proposalId, receipt);
  receipt.result = await session.refund.confirmAndIssue(submitted.proposalId);

  return { result: receipt.result, replayed: Boolean(previous) };
};

export const listOwnedOrders = async (
  actions: Pick<MockRefundActions, "getOrder">,
  orderIds: (customerId: string) => Promise<string[]>,
  session: RefundSession,
): Promise<OwnedMockOrder[]> => {
  const customerId = session.customerId;
  const ids = await orderIds(customerId);
  const orders = await Promise.all(
    ids.map((orderId) => actions.getOrder({ orderId, customerId })),
  );

  return orders.filter((order) => order !== null);
};
