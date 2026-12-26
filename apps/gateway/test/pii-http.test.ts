import assert from "node:assert/strict";
import { test } from "node:test";
import type { TraceEvent } from "@tomato/contracts";
import type { ChatRequest } from "../src/providers/provider.types.js";
import { ProviderError } from "../src/providers/provider-error.js";
import {
  chatFixture,
  chunk,
  completion,
  fakeProvider,
  chatInput,
} from "./chat.fixtures.js";
import {
  liveBudgetStore,
  syntheticBudgetConfig,
} from "./live-budget.fixtures.js";
import { createOpenAIProvider } from "../src/providers/openai.provider.js";
import { createGeminiProvider } from "../src/providers/gemini.provider.js";

const sensitive =
  "Email test@example.com; phone 9876543210; Aadhaar 1234 5678 9012; PAN ABCDE1234F";
const sanitized = "Email [EMAIL]; phone [PHONE]; Aadhaar [AADHAAR]; PAN [PAN]";
const fixture = (providers = [fakeProvider()]) => {
  const events: TraceEvent[] = [];
  const budgets = liveBudgetStore();
  const f = chatFixture(
    providers,
    false,
    undefined,
    undefined,
    60,
    budgets.store,
    syntheticBudgetConfig(providers),
    { emit: (event) => events.push(event) },
  );
  const send = (payload: unknown) =>
    f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: f.headers,
      payload,
    });

  return { ...f, events, budgets, send };
};

for (const stream of [false, true]) {
  test(`stream=${stream}: every retry and fallback receives sanitized input; terminal counts are not multiplied`, async (t) => {
    const seen: ChatRequest[] = [];
    const fail = async (request: ChatRequest): Promise<never> => {
      seen.push(request);

      throw new ProviderError("provider_unavailable", true);
    };
    const f = fixture([
      fakeProvider({
        complete: fail,
        stream: async function* (request) {
          await fail(request);
          yield* [];
        },
      }),
      fakeProvider({
        name: "gemini",
        model: "gemini-model",
        complete: async (request) => {
          seen.push(request);

          return completion;
        },
        stream: async function* (request) {
          seen.push(request);
          yield chunk;
          yield { ...chunk, choices: [], usage: completion.usage };
        },
      }),
    ]);

    t.after(() => f.client.close());

    const response = await f.send({
      ...chatInput,
      messages: [{ role: "user", content: sensitive }],
      stream,
    });
    const terminal = f.events.filter((event) => event.kind === "request");

    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["x-tomato-provider"], "gemini");
    assert.equal(seen.length, 3);
    assert.ok(
      seen.every((request) => request.messages[0]?.content === sanitized),
    );
    assert.equal(terminal.length, 1);
    assert.equal(terminal[0]?.piiVersion, "patterns-v1");
    assert.equal(terminal[0]?.piiStatus, "redacted");
    assert.deepEqual(terminal[0]?.redactions, {
      email: 1,
      phone: 1,
      aadhaar: 1,
      pan: 1,
    });
    assert.ok(
      f.events
        .filter((event) => event.kind !== "request")
        .every((event) => event.redactions === undefined),
    );
    assert.doesNotMatch(
      JSON.stringify(f.events),
      /test@example|9876543210|1234 5678|ABCDE1234F/,
    );
    assert.equal(f.budgets.spentTokens(), 12n);
  });
}

test("official provider SDK transports receive redacted JSON/tool data at both upstream endpoints", async (t) => {
  const bodies: Record<string, unknown>[] = [];
  const openai = createOpenAIProvider({
    apiKey: "synthetic-key",
    model: "openai-model",
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));

      return Response.json(
        {
          error: {
            message: "private provider diagnostic",
            type: "server_error",
          },
        },
        { status: 503 },
      );
    },
  });
  const gemini = createGeminiProvider({
    apiKey: "synthetic-key",
    model: "gemini-model",
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));

      return Response.json({ ...completion, model: "gemini-model" });
    },
  });
  const f = fixture([openai, gemini]);

  t.after(() => f.client.close());

  const response = await f.send({
    ...chatInput,
    messages: [
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call_193",
            type: "function",
            function: {
              name: "get_order",
              arguments: '{"email":"test\\u0040example.com","orderId":193}',
            },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: "call_193",
        content: '{"customer":{"phone":9876543210}}',
      },
      { role: "user", content: "मेरा पैन ABCDE१२३४F है।" },
    ],
  });

  assert.equal(response.statusCode, 200);
  assert.equal(bodies.length, 3);
  assert.doesNotMatch(
    JSON.stringify(bodies),
    /test@example|9876543210|ABCDE१२३४F/,
  );
  assert.ok(bodies.every((body) => JSON.stringify(body).includes("[EMAIL]")));
  assert.ok(bodies.every((body) => JSON.stringify(body).includes("call_193")));
  assert.ok(bodies.every((body) => JSON.stringify(body).includes("get_order")));
  assert.doesNotMatch(JSON.stringify(f.events), /private provider diagnostic/);
});

test("unsafe protocol and resource-limit failures happen before provider/budget execution and expose no matched values", async (t) => {
  let calls = 0;
  const f = fixture([
    fakeProvider({
      complete: async () => {
        calls += 1;

        return completion;
      },
    }),
  ]);

  t.after(() => f.client.close());

  for (const payload of [
    {
      ...chatInput,
      messages: [{ role: "user", name: "test@example.com", content: "Hello" }],
    },
    {
      ...chatInput,
      messages: [
        { role: "user", content: '{"a@example.com":1,"b@example.com":2}' },
      ],
    },
    {
      ...chatInput,
      messages: [
        { role: "user", content: "[".repeat(40) + "0" + "]".repeat(40) },
      ],
    },
    {
      ...chatInput,
      messages: [
        {
          role: "user",
          content: '{"customer":"test\\u0040example.com","customer":"safe"}',
        },
      ],
    },
    {
      ...chatInput,
      messages: [
        {
          role: "user",
          content: '{"orderId":9007199254740993,"email":"test@example.com"}',
        },
      ],
    },
  ]) {
    const response = await f.send(payload);

    assert.equal(response.statusCode, 400);
    assert.doesNotMatch(response.body, /test@example|a@example|b@example/);
  }

  assert.equal(calls, 0);
  assert.equal(f.budgets.records.size, 0);
  assert.ok(
    f.events.every(
      (event) =>
        event.kind === "request" &&
        event.piiStatus === "rejected" &&
        event.redactions === undefined,
    ),
  );
});

test("concurrent requests retain their own redaction counts, including clean requests", async (t) => {
  const f = fixture();

  t.after(() => f.client.close());

  const responses = await Promise.all(
    [sensitive, "Order 193"].map((content) =>
      f.send({ ...chatInput, messages: [{ role: "user", content }] }),
    ),
  );
  const [redacted, clean] = responses.map((response) =>
    f.events.find(
      (event) =>
        event.kind === "request" &&
        event.requestId === response.headers["x-request-id"],
    )!,
  );

  assert.equal(redacted!.piiStatus, "redacted");
  assert.equal(clean!.piiStatus, "clean");
  assert.deepEqual(clean!.redactions, {
    email: 0,
    phone: 0,
    aadhaar: 0,
    pan: 0,
  });
});
