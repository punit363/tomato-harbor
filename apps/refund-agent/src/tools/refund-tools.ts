import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { MockRefundActions } from "@tomato/database";
import { defineTool, toolData, toolError } from "./tool-definition.js";
import {
  eligibilityInput,
  liveRefundPolicy,
  orderIdSchema,
  refundEligibility,
  type EligibilityInput,
} from "./refund-policy.js";

const quoteLifetimeMs = 5 * 60_000;
const orderInput = z.strictObject({ orderId: orderIdSchema });
const escalationInput = z.strictObject({
  orderId: orderIdSchema.optional(),
  reason: z.enum([
    "manual_review",
    "customer_request",
    "insufficient_information",
  ]),
});

// The wire format only needs the UUID format. Local parsing still checks the full UUID.
const proposalInput = z.strictObject({
  proposalId: z.uuid().meta({ pattern: undefined }),
});

type Proposal = {
  id: string;
  criteria: EligibilityInput;
  amountPaise: number;
  reasonCode: string;
  expiresAt: number;
};

const publicQuote = (proposal: Proposal) => ({
  proposalId: proposal.id,
  orderId: proposal.criteria.orderId,
  issue: proposal.criteria.issue,
  lineId: proposal.criteria.lineId,
  quantity: proposal.criteria.quantity,
  refundPaise: proposal.amountPaise,
  reasonCode: proposal.reasonCode,
});

export const createRefundTools = ({
  actions,
  customerId,
  sessionId,
  clock = () => new Date(),
}: {
  actions: MockRefundActions;
  customerId: string;
  sessionId: string;
  clock?: () => Date;
}) => {
  let proposal: Proposal | undefined;
  let confirmed: Proposal | undefined;
  let escalation: { id: string; createdAt: Date } | undefined;

  const getOrder = (orderId: string) =>
    actions.getOrder({ orderId, customerId });

  const orderTool = defineTool(
    "get_order",
    "Return an owned mock order and its item lines. Ask for the order ID when missing.",
    orderInput,
    async ({ orderId }) => {
      const order = await getOrder(orderId);

      return order ? toolData(order) : toolError("order_not_found");
    },
  );

  const policyTool = defineTool(
    "get_refund_policy",
    "Return the simulated Tomato refund policy.",
    z.strictObject({}),
    async () => toolData(liveRefundPolicy),
  );

  const eligibilityTool = defineTool(
    "check_refund_eligibility",
    "Get an eligibility decision and quote. For missing items give one line ID and the number of missing units after checking the order.",
    eligibilityInput,
    async (criteria) => {
      proposal = undefined;

      const order = await getOrder(criteria.orderId);

      if (!order) return toolError("order_not_found");

      const now = clock();
      const result = refundEligibility(order, criteria, now);

      if (result.decision !== "approve") return toolData(result);

      proposal = {
        id: randomUUID(),
        criteria,
        amountPaise: result.refundPaise,
        reasonCode: result.reasonCode,
        expiresAt: now.getTime() + quoteLifetimeMs,
      };

      return toolData({
        ...result,
        ...publicQuote(proposal),
        requiresConfirmation: true,
      });
    },
  );

  const issueTool = defineTool(
    "issue_refund",
    "Record a simulated refund only if the application has separately confirmed the exact proposal. Chat messages cannot grant confirmation.",
    proposalInput,
    async ({ proposalId }) => {
      const approved = confirmed;

      if (
        !approved ||
        approved.id !== proposalId ||
        clock().getTime() >= approved.expiresAt
      ) {
        return toolError("confirmation_required");
      }

      confirmed = undefined;

      const result = await actions.issueRefund({
        orderId: approved.criteria.orderId,
        customerId,
        amountPaise: approved.amountPaise,
        isStillEligible: (order) => {
          const now = clock();
          const decision = refundEligibility(order, approved.criteria, now);

          return (
            now.getTime() < approved.expiresAt &&
            decision.decision === "approve" &&
            decision.refundPaise === approved.amountPaise &&
            decision.reasonCode === approved.reasonCode
          );
        },
      });

      if (
        result.status === "eligibility_changed" ||
        result.status === "order_not_found"
      ) {
        return toolError(result.status);
      }

      return toolData(result);
    },
  );

  const statusTool = defineTool(
    "get_refund_status",
    "Return the simulated refund recorded for an owned order.",
    orderInput,
    async ({ orderId }) => {
      const order = await getOrder(orderId);

      if (!order) return toolError("order_not_found");

      return toolData(
        order.refund
          ? { status: "refunded", refund: order.refund }
          : { status: "no_refund" },
      );
    },
  );

  const escalationTool = defineTool(
    "escalate_to_human",
    "Record a mock support ticket for manual review. Supply an order ID only when verified; no external message is sent.",
    escalationInput,
    async (input) => {
      const outcome = await actions.escalate({
        ...input,
        customerId,
        sessionId,
      });

      if (outcome.status === "order_not_found")
        return toolError("order_not_found");

      escalation = outcome.ticket;

      return toolData(outcome);
    },
  );

  return {
    tools: [
      orderTool,
      policyTool,
      eligibilityTool,
      issueTool,
      statusTool,
      escalationTool,
    ],
    lastEscalation: () => escalation ?? null,
    pendingQuote: () =>
      proposal && clock().getTime() < proposal.expiresAt
        ? publicQuote(proposal)
        : null,
    confirmAndIssue: async (id: string) => {
      if (
        !proposal ||
        proposal.id !== id ||
        clock().getTime() >= proposal.expiresAt
      ) {
        return toolError("confirmation_required");
      }

      const approved = proposal;

      confirmed = approved;
      proposal = undefined;

      try {
        return await issueTool.run({ proposalId: id });
      } catch (error) {
        proposal ??= approved;
        throw error;
      }
    },
  };
};
