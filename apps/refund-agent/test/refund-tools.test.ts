import assert from "node:assert/strict";
import { test } from "node:test";
import type { MockRefundActions, OwnedMockOrder } from "@tomato/database";
import type { AgentGateway } from "../src/agent-protocol.js";
import { runRefundAgent } from "../src/refund-agent.loop.js";
import { createRefundTools } from "../src/tools/refund-tools.js";
import { refundEligibility } from "../src/tools/refund-policy.js";

const delivery = new Date("2026-12-26T06:00:00.000Z");
const order: OwnedMockOrder = {
  id: "DEMO-1001",
  status: "delivered",
  totalPaise: 39900,
  placedAt: new Date("2026-12-26T05:00:00.000Z"),
  deliveredAt: delivery,
  cancelledBeforeDispatch: false,
  refund: null,
  items: [{ lineId: 1, title: "Wrap", unitPricePaise: 14900, quantity: 2 }],
};
const missing = {
  orderId: order.id,
  issue: "missing_item" as const,
  lineId: 1,
  quantity: 1,
};
const sessionId = "d62f112d-4f53-4ce9-8618-7b58d6df3e63";

const fixture = () => {
  let current = { ...order };
  let now = new Date("2026-12-26T08:00:00.000Z");
  const writes: number[] = [];
  const actions: MockRefundActions = {
    getOrder: async (scope) =>
      scope.customerId === "demo-alex" && scope.orderId === order.id
        ? current
        : null,
    issueRefund: async ({
      orderId,
      customerId,
      amountPaise,
      isStillEligible,
    }) => {
      assert.equal(customerId, "demo-alex");
      assert.equal(orderId, order.id);

      if (!isStillEligible(current)) return { status: "eligibility_changed" };

      const refund = { id: "fixture-refund", amountPaise, createdAt: now };

      writes.push(amountPaise);
      current = { ...current, refund };

      return { status: "issued", refund };
    },
    escalate: async ({ orderId, customerId, sessionId: actual, reason }) => {
      assert.equal(customerId, "demo-alex");
      assert.equal(actual, sessionId);
      assert.equal(reason, "manual_review");

      return orderId === undefined || orderId === order.id
        ? {
            status: "escalated",
            ticket: { id: "fixture-ticket", createdAt: now },
          }
        : { status: "order_not_found" };
    },
  };

  const tools = createRefundTools({
    actions,
    customerId: "demo-alex",
    sessionId,
    clock: () => now,
  });

  return {
    ...tools,
    writes,
    setOrder: (value: OwnedMockOrder) => {
      current = value;
    },
    setTime: (value: Date) => {
      now = value;
    },
    run: (name: string, input: unknown) =>
      tools.tools
        .find((tool) => tool.definition.function.name === name)!
        .run(input),
  };
};

test("publishes portable eligibility and proposal schemas while enforcing local validation", async () => {
  const agent = fixture();
  const definitions = Object.fromEntries(
    agent.tools.map(({ definition }) => [
      definition.function.name,
      JSON.parse(JSON.stringify(definition.function.parameters)).properties,
    ]),
  );

  assert.deepEqual(definitions.check_refund_eligibility.lineId, {
    type: "integer",
    exclusiveMinimum: 0,
  });
  assert.deepEqual(
    definitions.check_refund_eligibility.quantity,
    definitions.check_refund_eligibility.lineId,
  );
  assert.deepEqual(definitions.issue_refund.proposalId, {
    type: "string",
    format: "uuid",
  });

  const rejected = { ok: false, code: "invalid_arguments" };

  assert.deepEqual(
    await agent.run("check_refund_eligibility", {
      ...missing,
      lineId: 2147483648,
    }),
    rejected,
  );
  assert.deepEqual(
    await agent.run("check_refund_eligibility", {
      ...missing,
      quantity: 2147483648,
    }),
    rejected,
  );
  assert.deepEqual(
    await agent.run("issue_refund", { proposalId: "invalid-id" }),
    rejected,
  );
});

test("registers six tools and keeps customer scope outside tool arguments", async () => {
  const agent = fixture();

  assert.deepEqual(
    agent.tools.map((tool) => tool.definition.function.name),
    [
      "get_order",
      "get_refund_policy",
      "check_refund_eligibility",
      "issue_refund",
      "get_refund_status",
      "escalate_to_human",
    ],
  );
  assert.deepEqual(await agent.run("get_order", { orderId: "DEMO-1005" }), {
    ok: false,
    code: "order_not_found",
  });
  assert.deepEqual(
    await agent.run("get_order", { orderId: order.id, customerId: "demo-sam" }),
    { ok: false, code: "invalid_arguments" },
  );
  assert.deepEqual(await agent.run("get_order", { orderId: order.id }), {
    ok: true,
    data: order,
  });
  assert.equal((await agent.run("get_refund_policy", {})).ok, true);
  assert.deepEqual(
    await agent.run("get_refund_status", { orderId: order.id }),
    { ok: true, data: { status: "no_refund" } },
  );
  assert.equal(
    (
      await agent.run("escalate_to_human", {
        orderId: order.id,
        reason: "manual_review",
      })
    ).ok,
    true,
  );
  assert.deepEqual(
    await agent.run("escalate_to_human", {
      orderId: "DEMO-1005",
      reason: "manual_review",
    }),
    { ok: false, code: "order_not_found" },
  );
});

test("only application confirmation authorizes a simulated refund of the stored quote", async () => {
  const agent = fixture();

  assert.equal((await agent.run("check_refund_eligibility", missing)).ok, true);

  const quote = agent.pendingQuote()!;

  assert.equal(quote.refundPaise, 14900);
  assert.deepEqual(
    await agent.run("issue_refund", { proposalId: quote.proposalId }),
    { ok: false, code: "confirmation_required" },
  );
  assert.deepEqual(
    await agent.run("issue_refund", {
      proposalId: quote.proposalId,
      confirmed: true,
    }),
    { ok: false, code: "invalid_arguments" },
  );
  assert.deepEqual(agent.writes, []);
  assert.equal((await agent.confirmAndIssue(quote.proposalId)).ok, true);
  assert.deepEqual(agent.writes, [14900]);
  assert.deepEqual(await agent.confirmAndIssue(quote.proposalId), {
    ok: false,
    code: "confirmation_required",
  });
  assert.deepEqual(
    await agent.run("get_refund_status", { orderId: order.id }),
    {
      ok: true,
      data: {
        status: "refunded",
        refund: {
          id: "fixture-refund",
          amountPaise: 14900,
          createdAt: new Date("2026-12-26T08:00:00.000Z"),
        },
      },
    },
  );
});

test("confirmation fails closed when the quote changes, expires, or is superseded", async () => {
  const changed = fixture();

  await changed.run("check_refund_eligibility", missing);
  const original = changed.pendingQuote()!;

  changed.setOrder({
    ...order,
    items: [{ lineId: 1, title: "Wrap", unitPricePaise: 12900, quantity: 2 }],
  });
  assert.deepEqual(await changed.confirmAndIssue(original.proposalId), {
    ok: false,
    code: "eligibility_changed",
  });
  assert.deepEqual(changed.writes, []);

  const expired = fixture();

  await expired.run("check_refund_eligibility", missing);

  const expiring = expired.pendingQuote()!;

  expired.setTime(new Date("2026-12-26T08:05:00.000Z"));
  assert.deepEqual(await expired.confirmAndIssue(expiring.proposalId), {
    ok: false,
    code: "confirmation_required",
  });

  const superseded = fixture();

  await superseded.run("check_refund_eligibility", missing);
  const earlier = superseded.pendingQuote()!;

  await superseded.run("check_refund_eligibility", { ...missing, quantity: 2 });

  assert.deepEqual(await superseded.confirmAndIssue(earlier.proposalId), {
    ok: false,
    code: "confirmation_required",
  });
  assert.deepEqual(superseded.writes, []);
});

test("eligibility uses stored line value, rejects overclaims and respects policy priority", () => {
  const atDeadline = new Date(delivery.getTime() + 24 * 3_600_000);

  const discountedOrder = { ...order, totalPaise: 20000 };

  assert.deepEqual(
    refundEligibility(discountedOrder, { ...missing, quantity: 2 }, atDeadline),
    {
      decision: "approve",
      refundPaise: 20000,
      reasonCode: "missing_item",
    },
  );
  assert.equal(
    refundEligibility(discountedOrder, { ...missing, quantity: 3 }, atDeadline)
      .reasonCode,
    "invalid_amount",
  );

  assert.equal(
    refundEligibility(order, missing, atDeadline).refundPaise,
    14900,
  );
  assert.equal(
    refundEligibility(order, missing, new Date(atDeadline.getTime() + 1))
      .reasonCode,
    "outside_window",
  );
  assert.equal(
    refundEligibility(order, { ...missing, quantity: 3 }, atDeadline)
      .reasonCode,
    "invalid_amount",
  );
  assert.equal(
    refundEligibility(order, { ...missing, lineId: 99 }, atDeadline).reasonCode,
    "invalid_amount",
  );
  assert.equal(
    refundEligibility(
      order,
      { orderId: order.id, issue: "missing_item" },
      atDeadline,
    ).decision,
    "request_info",
  );
  assert.equal(
    refundEligibility(order, { ...missing, issue: "food_safety" }, atDeadline)
      .decision,
    "escalate",
  );
  assert.equal(
    refundEligibility(order, { ...missing, issue: "wrong_item" }, atDeadline)
      .refundPaise,
    order.totalPaise,
  );
  assert.equal(
    refundEligibility(order, { ...missing, issue: "changed_mind" }, atDeadline)
      .reasonCode,
    "policy_excludes",
  );
  assert.equal(
    refundEligibility(
      { ...order, status: "pending", deliveredAt: null },
      missing,
      atDeadline,
    ).reasonCode,
    "order_in_progress",
  );
  assert.equal(
    refundEligibility(
      {
        ...order,
        status: "cancelled",
        deliveredAt: null,
        cancelledBeforeDispatch: true,
      },
      missing,
      atDeadline,
    ).refundPaise,
    order.totalPaise,
  );
});

test("a fixture model can look up an order, obtain a quote, and stop for application confirmation", async () => {
  const agent = fixture();
  let modelTurn = 0;
  const gateway: AgentGateway = async ({ messages }) => {
    modelTurn++;

    if (modelTurn === 3) {
      const response = messages.at(-1);

      assert.equal(response?.role, "tool");

      if (response?.role === "tool" && typeof response.content === "string") {
        assert.equal(JSON.parse(response.content).data.refundPaise, 14900);
        assert.equal(
          JSON.parse(response.content).data.requiresConfirmation,
          true,
        );
      }

      return {
        ok: true,
        turn: {
          finish_reason: "stop",
          message: {
            role: "assistant",
            content: "Your quote is ₹149. Please confirm.",
          },
        },
      };
    }

    const step =
      modelTurn === 1
        ? {
            name: "get_order",
            arguments: JSON.stringify({ orderId: order.id }),
          }
        : {
            name: "check_refund_eligibility",
            arguments: JSON.stringify(missing),
          };

    return {
      ok: true,
      turn: {
        finish_reason: "tool_calls",
        message: {
          role: "assistant",
          content: null,
          tool_calls: [
            { id: "call-" + modelTurn, type: "function", function: step },
          ],
        },
      },
    };
  };

  const result = await runRefundAgent({
    gateway,
    tools: agent.tools,
    instructions: "Use the order and eligibility tools.",
    message: "One wrap is missing in DEMO-1001.",
    sessionId,
  });

  assert.equal(result.status, "answered");
  assert.deepEqual(
    result.toolEvents.map(({ name }) => name),
    ["get_order", "check_refund_eligibility"],
  );
  assert.deepEqual(agent.writes, []);
  assert.equal(
    (await agent.confirmAndIssue(agent.pendingQuote()!.proposalId)).ok,
    true,
  );
  assert.deepEqual(agent.writes, [14900]);
});
