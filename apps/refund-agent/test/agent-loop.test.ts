import assert from "node:assert/strict";
import type { ClientOptions } from "openai";
import { test } from "node:test";
import { createAgentGateway } from "../src/gateway-client.js";
import {
  createRefundConversation,
  runRefundAgent,
} from "../src/refund-agent.loop.js";
import type {
  AgentGateway,
  AgentTool,
  AgentTurn,
} from "../src/agent-protocol.js";

const input = {
  instructions: "Answer using the tools.",
  message: "What is my order status?",
};
const teamKey = "tm_" + "a".repeat(43);
const requestIds = [
  "d3d848d5-f4f8-40d7-bd4d-95c193b85a49",
  "b7a2eedb-a253-4de7-ae18-45c948f16590",
];
const sessionId = "d62f112d-4f53-4ce9-8618-7b58d6df3e63";

const tool = (run: AgentTool["run"]): AgentTool => ({
  definition: { type: "function", function: { name: "get_order" } },
  run,
});

const ask = (id: string, raw = "{}"): AgentTurn => ({
  finish_reason: "tool_calls",
  message: {
    role: "assistant",
    content: null,
    tool_calls: [
      {
        id,
        type: "function",
        function: { name: "get_order", arguments: raw },
        extra_content: { google: { thought_signature: "example-signature" } },
      },
    ],
  },
});

const reply: AgentTurn = {
  finish_reason: "stop",
  message: { role: "assistant", content: "The order was delivered." },
};

test("SDK sends both turns through Tomato with a matched tool reply and preserved signature", async () => {
  let requests = 0;
  const transport: NonNullable<ClientOptions["fetch"]> = async (
    target,
    init,
  ) => {
    const request = new Request(target, init);
    const body = await request.json();

    assert.equal(request.url, "http://127.0.0.1:4000/v1/chat/completions");
    assert.equal(request.headers.get("authorization"), "Bearer " + teamKey);
    assert.equal(request.headers.get("x-tomato-session-id"), sessionId);
    assert.equal(request.headers.get("cache-control"), "no-store");
    assert.equal(request.redirect, "error");
    assert.equal(body.model, "auto");
    assert.equal(body.max_completion_tokens, 512);

    if (requests === 1) {
      const assistant = body.messages[2];

      assert.deepEqual(assistant.tool_calls[0].extra_content, {
        google: { thought_signature: "example-signature" },
      });
      assert.deepEqual(body.messages[3], {
        role: "tool",
        tool_call_id: "call-1",
        content: '{"ok":true,"data":{"status":"delivered"}}',
      });
    }

    const turn =
      requests === 0 ? ask("call-1", '{"orderId":"DEMO-1001"}') : reply;
    const id = requestIds[requests++]!;

    return Response.json(
      { choices: [turn] },
      { headers: { "x-request-id": id } },
    );
  };

  const gateway = createAgentGateway(
    { origin: "http://127.0.0.1:4000", teamKey },
    transport,
  );
  const result = await runRefundAgent({
    ...input,
    gateway,
    sessionId,
    tools: [
      tool(async (args) => {
        assert.deepEqual(args, { orderId: "DEMO-1001" });

        return { ok: true, data: { status: "delivered" } };
      }),
    ],
  });

  assert.equal(result.status, "answered");
  assert.deepEqual(result.requestIds, requestIds);
  assert.deepEqual(result.toolEvents, [{ name: "get_order", outcome: "ok" }]);
});

test("eight completions cap the loop and the final unused tool call never executes", async () => {
  let modelTurns = 0;
  let actions = 0;
  const gateway: AgentGateway = async () => ({
    ok: true,
    turn: ask("call-" + ++modelTurns),
  });

  const result = await runRefundAgent({
    ...input,
    gateway,
    tools: [
      tool(async () => {
        actions++;

        return { ok: true, data: {} };
      }),
    ],
  });

  assert.equal(result.status, "turn_limit");
  assert.equal(modelTurns, 8);
  assert.equal(actions, 7);
});

test("malformed arguments return a tool error and duplicate delivery cannot execute", async () => {
  let actions = 0;
  let turns = 0;
  const gateway: AgentGateway = async ({ messages }) => {
    turns++;

    if (turns === 2) {
      assert.deepEqual(messages.at(-1), {
        role: "tool",
        tool_call_id: "repeat",
        content: '{"ok":false,"code":"invalid_arguments"}',
      });
    }

    return {
      ok: true,
      turn: ask("repeat", turns === 1 ? "invalid JSON" : "{}"),
    };
  };

  const result = await runRefundAgent({
    ...input,
    gateway,
    tools: [
      tool(async () => {
        actions++;

        return { ok: true, data: {} };
      }),
    ],
  });

  assert.equal(result.status, "invalid_response");
  assert.equal(actions, 0);
});

test("failed or cancelled requests make no tool call and SDK errors are never surfaced raw", async () => {
  let attempts = 0;
  const gateway = createAgentGateway(
    { origin: "http://127.0.0.1", teamKey },
    async () => {
      attempts++;

      return Response.json(
        { error: { message: "private provider diagnostic" } },
        {
          status: 503,
          headers: { "x-request-id": requestIds[0]! },
        },
      );
    },
  );
  const once = await runRefundAgent({ ...input, gateway, tools: [] });
  const aborted = await runRefundAgent({
    ...input,
    gateway,
    tools: [],
    signal: AbortSignal.abort(),
  });

  assert.equal(once.status, "gateway_error");
  assert.deepEqual(once.requestIds, [requestIds[0]]);
  assert.equal(JSON.stringify(once).includes("private"), false);
  assert.equal(aborted.status, "cancelled");
  assert.equal(attempts, 1);
});

test("the same conversation accepts clarification replies and shares the eight-turn cap", async () => {
  let modelTurns = 0;
  const gateway: AgentGateway = async ({ messages }) => {
    modelTurns++;

    if (modelTurns === 2) {
      assert.deepEqual(
        messages.map(({ role }) => role),
        ["system", "user", "assistant", "user"],
      );
      assert.equal(messages[1]!.content, "An item is missing.");
      assert.equal(messages[2]!.content, "What is the order ID?");
      assert.equal(messages[3]!.content, "DEMO-1001");
    }

    return {
      ok: true,
      turn: {
        finish_reason: "stop",
        message: {
          role: "assistant",
          content: modelTurns === 1 ? "What is the order ID?" : "Which item?",
        },
      },
    };
  };

  const conversation = createRefundConversation({
    gateway,
    tools: [],
    instructions: input.instructions,
  });

  assert.equal(
    (await conversation.send("An item is missing.")).status,
    "answered",
  );
  assert.equal((await conversation.send("DEMO-1001")).status, "answered");

  for (let i = 0; i < 6; i++) {
    assert.equal((await conversation.send("Please help.")).status, "answered");
  }

  assert.equal(conversation.remainingTurns(), 0);
  assert.equal((await conversation.send("One more turn")).status, "turn_limit");
  assert.equal(modelTurns, 8);
});

test("plain HTTP requires loopback or the explicit fixed Compose gateway opt-in", () => {
  assert.throws(() =>
    createAgentGateway({ origin: "http://gateway:4000", teamKey }),
  );
  assert.doesNotThrow(() =>
    createAgentGateway({
      origin: "http://gateway:4000",
      teamKey,
      allowComposeGateway: true,
    }),
  );

  for (const origin of [
    "http://gateway:4001",
    "http://gateway.example:4000",
    "http://gateway:4000/suffix",
    "http://operator:password@gateway:4000",
    "http://public.example",
  ]) {
    assert.throws(() =>
      createAgentGateway({ origin, teamKey, allowComposeGateway: true }),
    );
  }
});
