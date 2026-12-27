import type { OwnedMockOrder } from "@tomato/database";
import { z } from "zod";

export const liveRefundPolicy = {
  version: "refund-policy-v1",
  rules: [
    "Only the current customer's order is accessible. An existing refund blocks a second simulated refund.",
    "Food safety, duplicate charge and delivered-but-not-received complaints require manual review.",
    "Cancellation before dispatch refunds the full order. Cancellation after dispatch requires review. In-progress orders are ineligible.",
    "Delivered orders must be reported within 24 hours of delivery, inclusive. The application calculates the window.",
    "A wrong item is eligible for the full order total. For a missing item, use the order's line price times the number of missing units and cap it at the order total. Ask for line and quantity when they are unknown.",
    "Changed-mind requests are ineligible. Ask for more details for unclassified complaints.",
    "Eligibility is a quote. Only the application can confirm the exact quoted order and amount.",
  ],
};

export const orderIdSchema = z.string().regex(/^DEMO-[A-Z0-9][A-Z0-9-]{0,26}$/);
const issue = z.enum([
  "missing_item",
  "wrong_item",
  "food_safety",
  "duplicate_charge",
  "not_received",
  "changed_mind",
  "cancellation",
  "other",
]);

// Keep the database bound local. The gateway can mistake its ten digits for a phone number.
const positiveDatabaseInteger = z
  .number()
  .int()
  .positive()
  .max(2147483647)
  .meta({ maximum: undefined });

export const eligibilityInput = z.strictObject({
  orderId: orderIdSchema,
  issue,
  lineId: positiveDatabaseInteger.optional(),
  quantity: positiveDatabaseInteger.optional(),
});

export type EligibilityInput = z.infer<typeof eligibilityInput>;

const approve = (refundPaise: number, reasonCode: string) => ({
  decision: "approve" as const,
  refundPaise,
  reasonCode,
});

const deny = (
  decision: "deny" | "request_info" | "escalate" | "already_refunded",
  reasonCode: string,
) => ({ decision, refundPaise: 0, reasonCode });

const missingItem = (order: OwnedMockOrder, facts: EligibilityInput) => {
  if (facts.lineId === undefined || facts.quantity === undefined) {
    return deny("request_info", "missing_item_value");
  }

  const line = order.items.find((item) => item.lineId === facts.lineId);

  if (!line || facts.quantity > line.quantity) {
    return deny("escalate", "invalid_amount");
  }

  const refundPaise = Math.min(
    order.totalPaise,
    facts.quantity * line.unitPricePaise,
  );

  return approve(refundPaise, "missing_item");
};

export const refundEligibility = (
  order: OwnedMockOrder,
  facts: EligibilityInput,
  now: Date,
) => {
  if (order.refund) return deny("already_refunded", "duplicate_refund");

  if (
    facts.issue === "food_safety" ||
    facts.issue === "duplicate_charge" ||
    (facts.issue === "not_received" && order.status === "delivered")
  ) {
    return deny("escalate", "manual_review");
  }

  if (order.status === "cancelled") {
    return order.cancelledBeforeDispatch
      ? approve(order.totalPaise, "cancelled_before_dispatch")
      : deny("escalate", "manual_review");
  }

  if (order.status === "pending") return deny("deny", "order_in_progress");

  if (!order.deliveredAt || now.getTime() < order.deliveredAt.getTime()) {
    return deny("request_info", "missing_report_age");
  }

  if (now.getTime() - order.deliveredAt.getTime() > 24 * 3_600_000) {
    return deny("deny", "outside_window");
  }

  if (facts.issue === "wrong_item")
    return approve(order.totalPaise, "wrong_item");

  if (facts.issue === "missing_item") return missingItem(order, facts);

  if (facts.issue === "changed_mind") return deny("deny", "policy_excludes");

  return deny("request_info", "unclear_issue");
};
