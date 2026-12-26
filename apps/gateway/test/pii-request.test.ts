import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatRequest } from "../src/providers/provider.types.js";
import { redactRequest } from "../src/guardrails/pii/redact-request.js";
import { PiiRedactionError } from "../src/guardrails/pii/pii.types.js";

const input = (content: string): ChatRequest => ({
  messages: [{ role: "user", content }],
});
const rejects = (code: PiiRedactionError["code"]) => (error: unknown) =>
  error instanceof PiiRedactionError && error.code === code;

const conversation = (): ChatRequest => ({
  messages: [
    { role: "system", content: "Protect test@example.com" },
    { role: "developer", content: [{ type: "text", text: "PAN ABCDE1234F" }] },
    {
      role: "user",
      content: [
        { type: "text", text: "My number is 98765" },
        { type: "text", text: "43210" },
      ],
    },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "call_order_193",
          type: "function",
          function: {
            name: "get_order",
            arguments:
              '{"email":"test\\u0040example.com","nested":{"phone":9876543210},"orderId":193}',
          },
        } as never,
      ],
    },
    {
      role: "tool",
      tool_call_id: "call_order_193",
      content: '{"customer":{"aadhaar":"१२३४ ५६७८ ९०१२"},"orderId":193}',
    },
    {
      role: "assistant",
      content: "Contact test@example.com",
      refusal: "Phone 9876543210",
    },
  ],
  user: "test@example.com",
  tools: [
    {
      type: "function",
      function: {
        name: "get_order",
        description: "Contact test@example.com",
        parameters: {
          type: "object",
          properties: {
            orderId: {
              type: "integer",
              description: "Phone 9876543210",
              enum: [193],
            },
          },
          required: ["orderId"],
          additionalProperties: false,
        },
      },
    },
  ],
  response_format: {
    type: "json_schema",
    json_schema: {
      name: "refund_decision",
      description: "PAN ABCDE1234F",
      schema: {
        type: "object",
        properties: {
          decision: {
            type: "string",
            description: "Contact test@example.com",
            enum: ["approve", "reject"],
          },
        },
        required: ["decision"],
      },
      strict: true,
    },
  },
});

test("nested text, JSON escapes, numeric values and split text parts are sanitized without mutating input", () => {
  const original = conversation();
  const snapshot = structuredClone(original);
  const result = redactRequest(original);
  const messages = result.request.messages;

  assert.deepEqual(original, snapshot);
  assert.equal(messages[0]?.content, "Protect [EMAIL]");
  assert.deepEqual(messages[2]?.content, [
    { type: "text", text: "My number is [PHONE]" },
  ]);
  assert.equal(messages[3]?.role, "assistant");

  if (messages[3]?.role !== "assistant") throw new Error("Missing assistant");

  const call = messages[3].tool_calls?.[0];

  assert.ok(call && call.type === "function");
  assert.equal(call.id, "call_order_193");
  assert.equal(call.function.name, "get_order");
  assert.deepEqual(JSON.parse(call.function.arguments), {
    email: "[EMAIL]",
    nested: { phone: "[PHONE]" },
    orderId: 193,
  });

  assert.deepEqual(JSON.parse(String(messages[4]?.content)), {
    customer: { aadhaar: "[AADHAAR]" },
    orderId: 193,
  });
  assert.equal(result.request.user, "[EMAIL]");
  assert.doesNotMatch(
    JSON.stringify(result.request),
    /test@example|9876543210|ABCDE1234F|१२३४/,
  );
  assert.equal(result.version, "patterns-v1");
  assert.ok(
    result.counts.email > 0 &&
      result.counts.phone > 0 &&
      result.counts.aadhaar > 0 &&
      result.counts.pan > 0,
  );
});

test("safe protocol names, signatures, schema constraints, whitespace and caller objects are preserved", () => {
  const request: ChatRequest = {
    messages: [
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call_193",
            type: "function",
            function: { name: "get_order", arguments: '{ "orderId": 193 }' },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: "call_193",
        content: '{ "state": "delivered" }',
      },
      {
        role: "user",
        content: [
          { type: "text", text: "Order " },
          { type: "text", text: "193" },
        ],
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "get_order",
          parameters: {
            type: "object",
            properties: { orderId: { type: "integer", enum: [193] } },
            required: ["orderId"],
          },
        },
      },
    ],
    tool_choice: { type: "function", function: { name: "get_order" } },
    stop: ["END"],
    temperature: 0.2,
    response_format: undefined,
  };
  const result = redactRequest(request);

  assert.deepEqual(result.request, request);
  assert.deepEqual(result.counts, { email: 0, phone: 0, aadhaar: 0, pan: 0 });
  assert.notEqual(result.request.messages, request.messages);
});

for (const request of [
  {
    messages: [{ role: "tool", tool_call_id: "9876543210", content: "result" }],
  },
  { messages: [{ role: "user", name: "test@example.com", content: "Hello" }] },
  {
    messages: [
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call_193",
            type: "function",
            function: { name: "test@example.com", arguments: "{}" },
          },
        ],
      },
    ],
  },
  { ...input("Hello"), stop: "test@example.com" },
  {
    ...input("Hello"),
    tools: [
      {
        type: "function",
        function: {
          name: "get_order",
          parameters: { type: "string", enum: ["test@example.com"] },
        },
      },
    ],
  },
  {
    ...input("Hello"),
    tools: [
      {
        type: "function",
        function: {
          name: "get_order",
          parameters: {
            properties: { "test@example.com": { type: "string" } },
          },
        },
      },
    ],
  },
  {
    ...input("Hello"),
    response_format: {
      type: "json_schema",
      json_schema: { name: "test@example.com", schema: { type: "object" } },
    },
  },
]) {
  test("PII in protected protocol/schema fields is rejected instead of changing the contract", () => {
    assert.throws(
      () => redactRequest(request as ChatRequest),
      rejects("pii_protected_field"),
    );
  });
}

test("renaming sensitive JSON keys cannot silently overwrite another value", () => {
  assert.throws(
    () => redactRequest(input('{"a@example.com":1,"b@example.com":2}')),
    rejects("pii_unsafe_structure"),
  );
});

test("deep or excessively broad JSON is rejected with a bounded generic error", () => {
  const deep = "[".repeat(40) + '"test@example.com"' + "]".repeat(40);
  const broad = JSON.stringify(Array.from({ length: 11000 }, () => "safe"));

  assert.throws(
    () => redactRequest(input(deep)),
    rejects("pii_redaction_limit"),
  );
  assert.throws(
    () => redactRequest(input(broad)),
    rejects("pii_redaction_limit"),
  );
});

test("content keys cannot pollute object prototypes and redaction remains idempotent", () => {
  const first = redactRequest(
    input('{"__proto__":{"email":"test@example.com"},"orderId":193}'),
  );
  const second = redactRequest(first.request);

  assert.equal(({} as Record<string, unknown>).email, undefined);
  assert.deepEqual(
    JSON.parse(String(first.request.messages[0]?.content)),
    JSON.parse('{"__proto__":{"email":"[EMAIL]"},"orderId":193}'),
  );
  assert.deepEqual(second.request, first.request);
  assert.ok(Object.values(second.counts).every((value) => value === 0));
});

test("JSON parsing cannot restore a sensitive value discarded by duplicate keys", () => {
  assert.throws(
    () =>
      redactRequest(input('{"customer":"test@example.com","customer":"safe"}')),
    rejects("pii_unsafe_structure"),
  );

  const result = redactRequest(
    input('{"customer":"test@example.com","customer":"other@example.com"}'),
  );

  assert.deepEqual(JSON.parse(String(result.request.messages[0]?.content)), {
    customer: "[EMAIL]",
  });
  assert.doesNotMatch(JSON.stringify(result.request), /example.com/);
});

test("sensitive numeric fragments cannot bypass scanning through fractional JSON values or schema constraints", () => {
  assert.throws(
    () => redactRequest(input('{"phone":9876543210.5}')),
    rejects("pii_unsafe_structure"),
  );
  assert.throws(
    () =>
      redactRequest({
        ...input("Hello"),
        tools: [
          {
            type: "function",
            function: {
              name: "get_order",
              parameters: { type: "number", minimum: 9876543210.5 },
            },
          },
        ],
      }),
    rejects("pii_protected_field"),
  );
});

test("signed history is preserved byte-for-byte when safe and rejected if redaction would change it", () => {
  const safe: ChatRequest = {
    messages: [
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call_order_193",
            type: "function",
            function: { name: "get_order", arguments: '{ "orderId": 193 }' },
            extra_content: {
              google: { thought_signature: "opaque-signature-kept-exactly" },
            },
          } as never,
        ],
      },
    ],
  };
  const unsafe = structuredClone(safe);

  if (unsafe.messages[0]?.role !== "assistant")
    throw new Error("Missing assistant");

  const call = unsafe.messages[0].tool_calls![0]!;

  if (call.type !== "function") throw new Error("Missing function");

  call.function.arguments = '{"email":"test@example.com"}';

  assert.deepEqual(redactRequest(safe).request, safe);
  assert.throws(() => redactRequest(unsafe), rejects("pii_protected_field"));
});
