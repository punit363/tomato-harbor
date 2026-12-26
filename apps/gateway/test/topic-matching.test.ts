import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeTopicText, topicPolicySchema } from "@tomato/contracts";
import { createTopicMatcher } from "../src/guardrails/topics/match-topics.js";
import { inspectTopicContent } from "../src/guardrails/topics/inspect-content.js";
import { TopicGuardError } from "../src/guardrails/topics/topic-error.js";
import type { ChatRequest } from "../src/providers/provider.types.js";

const policy = [
  {
    id: "gambling",
    phrases: ["gambling", "sports betting", "सट्टेबाजी", "bet"],
  },
];
const blocked = (error: unknown) =>
  error instanceof TopicGuardError && error.code === "topic_blocked";
const inspect = (content: string) =>
  inspectTopicContent(
    { messages: [{ role: "user", content }] },
    createTopicMatcher(policy),
  );

for (const text of [
  "Explain GAMBLING",
  "sports \n\t betting",
  "ＳＰＯＲＴＳ　ＢＥＴＴＩＮＧ",
  "सट्टेबाजी के बारे में बताओ",
  "Do not discuss gambling.",
  "😀 bet!",
  "#gambling",
  ' {"query":"gamb\\u006cing"}',
  '{"data":[{"topic":"सट्टेबाजी"}]}',
  '{"gambling":"value"}',
]) {
  test(`blocks normalized literal content: ${text}`, () => {
    assert.throws(() => inspect(text), blocked);
  });
}

for (const text of [
  "A better refund",
  "alphabet",
  "gambling_tools",
  "notgambling",
  "सट्टेबाजीकरण",
  "Order 193 is late",
  ' {"customer":"safe","orderId":193} ',
]) {
  test(`preserves phrase boundaries: ${text}`, () => {
    assert.doesNotThrow(() => inspect(text));
  });
}

test("phrases are literal text rather than caller-controlled regular expressions", () => {
  const matches = createTopicMatcher([
    { id: "literal", phrases: [".*", "a+b", "(bet)", "[casino]"] },
  ]);

  assert.equal(matches("all ordinary text"), false);
  assert.equal(matches("literal .* here"), true);
  assert.equal(matches("literal a+b here"), true);
  assert.equal(matches("literal (bet) here"), true);
  assert.equal(matches("literal [casino] here"), true);
});

test("split text parts, tool data and descriptions are inspected without mutating requests", () => {
  const requests: ChatRequest[] = [
    {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "gam" },
            { type: "text", text: "bling" },
          ],
        },
      ],
    },
    { messages: [{ role: "assistant", content: null, refusal: "gambling" }] },
    {
      messages: [
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "safe_id",
              type: "function",
              function: {
                name: "get_order",
                arguments: '{"query":"gambling"}',
              },
            },
          ],
        },
      ],
    },
    {
      messages: [
        {
          role: "tool",
          tool_call_id: "safe_id",
          content: '{"topic":"sports betting"}',
        },
      ],
    },
    {
      messages: [{ role: "user", content: "Hello" }],
      tools: [
        {
          type: "function",
          function: { name: "get_order", description: "gambling" },
        },
      ],
    },
    {
      messages: [{ role: "user", content: "Hello" }],
      tools: [
        {
          type: "function",
          function: {
            name: "get_order",
            parameters: {
              properties: { field: { type: "string", examples: ["gambling"] } },
            },
          },
        },
      ],
    },
    {
      messages: [{ role: "user", content: "Hello" }],
      response_format: {
        type: "json_schema",
        json_schema: { name: "decision", description: "gambling" },
      },
    },
  ];

  for (const request of requests) {
    const before = structuredClone(request);

    assert.throws(
      () => inspectTopicContent(request, createTopicMatcher(policy)),
      blocked,
    );
    assert.deepEqual(request, before);
  }
});

test("protocol identifiers, opaque signatures and schema structural fields are not conversational text", () => {
  const request: ChatRequest = {
    messages: [
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "gambling",
            type: "function",
            function: { name: "gambling", arguments: "{}" },
            extra_content: { google: { thought_signature: "gambling" } },
          } as never,
        ],
      },
      { role: "tool", tool_call_id: "gambling", content: "safe" },
    ],
    user: "gambling",
    tools: [
      {
        type: "function",
        function: {
          name: "gambling",
          parameters: {
            type: "object",
            properties: { gambling: { type: "string", enum: ["gambling"] } },
            required: ["gambling"],
          },
        },
      },
    ],
  };

  assert.doesNotThrow(() =>
    inspectTopicContent(request, createTopicMatcher(policy)),
  );
});

test("unsafe JSON and scanning budgets fail closed", () => {
  for (const content of [
    '{"topic":"gamb\\u006cing","topic":"safe"}',
    '{"id":9007199254740993}',
    "[".repeat(40) + "0" + "]".repeat(40),
    JSON.stringify(Array.from({ length: 11000 }, () => "safe")),
  ]) {
    assert.throws(
      () => inspect(content),
      (error) => error instanceof TopicGuardError && error.status === 400,
    );
  }

  const matches = createTopicMatcher(
    Array.from({ length: 100 }, (_, index) => ({
      id: `topic${index}`,
      phrases: [`word${index}`],
    })),
  );

  assert.throws(
    () => matches("x".repeat(84000)),
    (error) =>
      error instanceof TopicGuardError && error.code === "topics_scan_limit",
  );
});

test("policy validation normalizes phrases, rejects duplicates and bounds configuration", () => {
  assert.deepEqual(
    topicPolicySchema.parse({
      schemaVersion: 1,
      topics: [{ id: "one", phrases: ["  SPORTS\nBETTING  "] }],
    }).topics[0]?.phrases,
    ["sports betting"],
  );

  for (const topics of [
    [{ id: "one", phrases: ["   "] }],
    [{ id: "one", phrases: ["BET", "bet"] }],
    [
      { id: "one", phrases: ["safe"] },
      { id: "one", phrases: ["other"] },
    ],
    [{ id: "one", phrases: ["x".repeat(161)] }],
    Array.from({ length: 21 }, (_, index) => ({
      id: `topic${index}`,
      phrases: ["word"],
    })),
    Array.from({ length: 6 }, (_, index) => ({
      id: `topic${index}`,
      phrases: Array.from({ length: 20 }, (_, phrase) => `word${phrase}`),
    })),
  ])
    assert.equal(
      topicPolicySchema.safeParse({ schemaVersion: 1, topics }).success,
      false,
    );
});

for (const original of ["J\u030c", "\u03aa\u0301"]) {
  test(`normalization stays stable and blocks the original Unicode phrase: ${original}`, () => {
    const normalized = normalizeTopicText(original);
    const config = topicPolicySchema.parse({
      schemaVersion: 1,
      topics: [{ id: "unicode", phrases: [original] }],
    });
    const reread = topicPolicySchema.parse(config);

    assert.equal(normalizeTopicText(normalized), normalized);
    assert.deepEqual(reread, config);
    assert.equal(createTopicMatcher(reread.topics)(original), true);
  });
}
