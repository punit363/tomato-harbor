import assert from "node:assert/strict";
import { once } from "node:events";
import type { Server } from "node:http";
import { test } from "node:test";
import type { MockRefundActions, OwnedMockOrder } from "@tomato/database";
import type { AgentGateway } from "../src/agent-protocol.js";
import { createRefundApp } from "../src/http/refund-app.js";

const browserOrigin = "https://demo.example.test";
const codes = { "demo-alex": "A".repeat(43), "demo-sam": "B".repeat(43) };
const now = new Date("2026-12-26T08:00:00Z");
const order: OwnedMockOrder = {
  id: "DEMO-1001",
  status: "delivered",
  totalPaise: 39900,
  placedAt: new Date("2026-12-26T02:00:00Z"),
  deliveredAt: new Date("2026-12-26T04:00:00Z"),
  items: [{ lineId: 1, title: "Wrap", quantity: 2, unitPricePaise: 14900 }],
  cancelledBeforeDispatch: false,
  refund: null,
};

const fixture = async (
  t: { after: (fn: () => Promise<void>) => void },
  { loseWriteReply = false, answerOnly = false } = {},
) => {
  let writes = 0;
  let clock = now;
  let current = order;
  let release: (() => void) | undefined;
  const actions: MockRefundActions = {
    getOrder: async ({ customerId, orderId }) =>
      customerId === "demo-alex" && orderId === order.id ? current : null,
    issueRefund: async ({
      customerId,
      orderId,
      amountPaise,
      isStillEligible,
    }) => {
      assert.equal(customerId, "demo-alex");
      assert.equal(orderId, order.id);
      if (current.refund)
        return { status: "already_refunded", refund: current.refund };

      assert.ok(isStillEligible(current));

      writes++;

      if (!loseWriteReply)
        await new Promise<void>((resolve) => {
          release = resolve;
        });

      const refund = { id: "refund-1", amountPaise, createdAt: clock };

      current = { ...current, refund };

      if (loseWriteReply) throw new Error("lost confirmation response");

      return { status: "issued", refund };
    },
    escalate: async () => ({
      status: "escalated",
      ticket: { id: "ticket-1", createdAt: clock },
    }),
  };
  const gateway: AgentGateway = async ({ messages }) => {
    if (answerOnly || messages.at(-1)?.role === "tool") {
      return {
        ok: true,
        turn: {
          finish_reason: "stop",
          message: {
            role: "assistant",
            content: "Please confirm the exact quote.",
          },
        },
      };
    }

    return {
      ok: true,
      turn: {
        finish_reason: "tool_calls",
        message: {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "call-1",
              type: "function",
              function: {
                name: "check_refund_eligibility",
                arguments:
                  '{"orderId":"DEMO-1001","issue":"missing_item","lineId":1,"quantity":1}',
              },
            },
          ],
        },
      },
    };
  };
  const server: Server = createRefundApp({
    gateway,
    actions,
    codes,
    publicOrigin: browserOrigin,
    listOrderIds: async () => [order.id],
    clock: () => clock,
  }).listen(0, "127.0.0.1");

  t.after(async () => {
    release?.();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  await once(server, "listening");

  const local = server.address();

  assert.ok(local && typeof local !== "string");

  const call = (
    path: string,
    method: string,
    body?: unknown,
    token?: string,
    origin = browserOrigin,
  ) =>
    fetch("http://127.0.0.1:" + local.port + "/api/refund/" + path, {
      method,
      headers: {
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(token ? { cookie: token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const signIn = async (customerId: keyof typeof codes) => {
    const response = await call("session", "POST", {
      customerId,
      accessCode: codes[customerId],
    });

    assert.equal(response.status, 201);

    const header = response.headers.get("set-cookie")!;

    assert.match(header, /; HttpOnly; SameSite=Strict; Secure$/);

    return header.split(";")[0]!;
  };

  return {
    call,
    signIn,
    writes: () => writes,
    resume: () => release?.(),
    advance: () => {
      clock = new Date(clock.getTime() + 31 * 60_000);
    },
  };
};

test("browser sessions require the matching customer code, secure cookie, and same-origin writes", async (t) => {
  const f = await fixture(t);
  const originAttack = await f.call(
    "session",
    "POST",
    { customerId: "demo-alex", accessCode: codes["demo-alex"] },
    undefined,
    "https://foreign.example",
  );
  const wrongCode = await f.call("session", "POST", {
    customerId: "demo-sam",
    accessCode: codes["demo-alex"],
  });

  assert.equal(originAttack.status, 403);
  assert.equal(wrongCode.status, 401);
  assert.equal((await f.call("orders", "GET")).status, 401);

  const alex = await f.signIn("demo-alex");
  const sam = await f.signIn("demo-sam");
  const owned = await (await f.call("orders", "GET", undefined, alex)).json();
  const foreign = await (await f.call("orders", "GET", undefined, sam)).json();

  assert.equal(owned.orders[0].id, order.id);
  assert.deepEqual(foreign.orders, []);
  assert.equal(
    (
      await f.call(
        "messages",
        "POST",
        { message: "hi" },
        alex,
        "https://foreign.example",
      )
    ).status,
    403,
  );
  assert.equal(
    (await f.call("session", "DELETE", undefined, alex)).status,
    204,
  );
  assert.equal((await f.call("session", "GET", undefined, alex)).status, 401);

  f.advance();

  assert.equal((await f.call("session", "GET", undefined, sam)).status, 401);
});

test("exact quote confirmation rejects another customer, serializes concurrent submissions and replays the result", async (t) => {
  const f = await fixture(t);
  const alex = await f.signIn("demo-alex");
  const sam = await f.signIn("demo-sam");
  const chat = await f.call(
    "messages",
    "POST",
    { message: "My wrap was missing" },
    alex,
  );
  const view = await chat.json();
  const { proposalId, orderId, refundPaise } = view.session.quote;
  const approval = { proposalId, orderId, refundPaise };

  assert.equal(chat.status, 200);
  assert.equal(refundPaise, 14900);
  assert.equal((await f.call("confirm", "POST", approval, sam)).status, 409);
  assert.equal(
    (await f.call("confirm", "POST", { ...approval, refundPaise: 15000 }, alex))
      .status,
    409,
  );
  assert.equal(f.writes(), 0);

  const pending = f.call("confirm", "POST", approval, alex);

  for (let turns = 0; turns < 40 && f.writes() === 0; turns++)
    await Bun.sleep(10);

  assert.equal(f.writes(), 1);
  assert.equal((await f.call("confirm", "POST", approval, alex)).status, 409);

  f.resume();

  const original = await (await pending).json();
  const replay = await (await f.call("confirm", "POST", approval, alex)).json();

  assert.equal(original.replayed, false);
  assert.equal(replay.replayed, true);
  assert.deepEqual(original.result, replay.result);
  assert.equal(f.writes(), 1);
});

test("an uncertain write can be retried without issuing a second refund", async (t) => {
  const f = await fixture(t, { loseWriteReply: true });
  const alex = await f.signIn("demo-alex");
  const chat = await (
    await f.call("messages", "POST", { message: "My wrap was missing" }, alex)
  ).json();
  const { proposalId, orderId, refundPaise } = chat.session.quote;
  const approval = { proposalId, orderId, refundPaise };

  assert.equal((await f.call("confirm", "POST", approval, alex)).status, 503);

  const recovered = await f.call("confirm", "POST", approval, alex);
  const outcome = await recovered.json();

  assert.equal(recovered.status, 200);
  assert.equal(outcome.replayed, true);
  assert.equal(outcome.result.data.status, "already_refunded");
  assert.equal(outcome.result.data.refund.id, "refund-1");
  assert.equal(f.writes(), 1);
});

test("exhausted sessions never store additional submitted messages", async (t) => {
  const f = await fixture(t, { answerOnly: true });
  const alex = await f.signIn("demo-alex");

  for (let index = 0; index < 8; index++) {
    const response = await f.call(
      "messages",
      "POST",
      { message: "Help with my order" },
      alex,
    );

    assert.equal((await response.json()).outcome, "answered");
  }

  for (let index = 0; index < 4; index++) {
    const response = await (
      await f.call("messages", "POST", { message: "Unaccepted message" }, alex)
    ).json();

    assert.equal(response.outcome, "turn_limit");
    assert.equal(response.session.messages.length, 16);
  }
});
