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
) => {
  const previous = session.receipts.get(submitted.proposalId);

  if (previous) {
    return sameConfirmation(submitted, previous.submitted)
      ? { result: previous.result, replayed: true }
      : undefined;
  }

  const quote = session.refund.pendingQuote();

  if (!quote || !sameConfirmation(submitted, quote)) return undefined;

  const result = await session.refund.confirmAndIssue(submitted.proposalId);

  session.receipts.set(submitted.proposalId, { submitted, result });

  return { result, replayed: false };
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
