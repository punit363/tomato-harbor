import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareOutputValidation } from "../src/guardrails/schema/validate-output.js";
import {
  createSchemaJobRunner,
  runSchemaJob,
} from "../src/guardrails/schema/schema-job.js";
import { SchemaValidationError } from "../src/guardrails/schema/schema-error.js";
import { completion } from "./chat.fixtures.js";

const schema = {
  type: "object",
  properties: {
    approved: { type: "boolean" },
    amount: { type: "number", minimum: 0 },
  },
  required: ["approved", "amount"],
  additionalProperties: false,
};
const request = (value: Record<string, unknown> = schema) => ({
  messages: [{ role: "user" as const, content: "Refund?" }],
  response_format: {
    type: "json_schema" as const,
    json_schema: { name: "decision", schema: value },
  },
});
const code = (expected: string) => (error: unknown) =>
  error instanceof SchemaValidationError && error.code === expected;

test("Ajv accepts valid JSON without coercing, deleting fields, supplying defaults or changing source", async () => {
  const input = request();
  const before = structuredClone(input);
  const validator = (await prepareOutputValidation(input))!;
  const result = {
    ...completion,
    choices: [
      {
        ...completion.choices[0]!,
        message: {
          ...completion.choices[0]!.message,
          content: '{"approved":true,"amount":250}',
        },
      },
    ],
  };

  await validator.completion(result);
  assert.deepEqual(input, before);
  assert.equal(
    result.choices[0]!.message.content,
    '{"approved":true,"amount":250}',
  );

  for (const value of [
    '{"approved":"yes","amount":"250"}',
    '{"approved":true}',
    '{"approved":true,"amount":-1}',
    '{"approved":true,"amount":1,"extra":1}',
    "```json\n{}\n```",
    "{bad",
    '{"approved":true,"amount":1,"amount":2}',
    '{"approved":true,"amount":9007199254740993}',
  ])
    await assert.rejects(
      validator.content(value),
      code("schema_output_invalid"),
    );
});

test("schema compilation rejects invalid/unknown schemas, unresolved refs, async schemas and unsupported dialects", async () => {
  for (const value of [
    { type: "nonsense" },
    { mystery: true },
    { $ref: "https://example.com/not-loaded" },
    { $async: true, type: "object" },
    { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object" },
    { type: "string", format: "email" },
  ])
    await assert.rejects(
      prepareOutputValidation(request(value)),
      code("schema_invalid"),
    );

  await assert.rejects(
    prepareOutputValidation({
      ...request(),
      response_format: {
        type: "json_schema",
        json_schema: { name: "missing" },
      },
    }),
    code("schema_invalid"),
  );
});

test("draft-07 constraints, local definitions and union types are validated", async () => {
  const validator = (await prepareOutputValidation(
    request({
      type: "object",
      properties: {
        status: { enum: ["approved", "denied"] },
        amount: { $ref: "#/definitions/amount" },
        tags: {
          type: "array",
          items: { type: "string", minLength: 1 },
          maxItems: 2,
        },
        note: { type: ["string", "null"] },
      },
      required: ["status", "amount"],
      definitions: { amount: { type: "integer", minimum: 0, maximum: 1000 } },
    }),
  ))!;

  await validator.content(
    '{"status":"approved","amount":10,"tags":["a"],"note":null}',
  );

  for (const content of [
    '{"status":"other","amount":10}',
    '{"status":"approved","amount":1.5}',
    '{"status":"approved","amount":1001}',
    '{"status":"approved","amount":1,"tags":[""]}',
  ])
    await assert.rejects(
      validator.content(content),
      code("schema_output_invalid"),
    );
});

test("schema jobs do not retain IDs, validators or caller data between requests", async () => {
  await runSchemaJob({
    schema: JSON.stringify({ $id: "urn:example:shared", const: "first" }),
    content: '"first"',
  });
  await runSchemaJob({
    schema: JSON.stringify({ $id: "urn:example:shared", const: "second" }),
    content: '"second"',
  });
});

test("schema/output size bounds and already cancelled admission fail safely", async () => {
  await assert.rejects(
    prepareOutputValidation(request({ description: "x".repeat(33000) })),
    code("schema_limit"),
  );

  const validator = (await prepareOutputValidation(request()))!;

  await assert.rejects(
    validator.content("x".repeat(524289)),
    code("schema_output_limit"),
  );
  await assert.rejects(
    prepareOutputValidation(
      request(),
      AbortSignal.abort(new Error("Cancelled")),
    ),
    /Cancelled/,
  );
  assert.equal(
    await prepareOutputValidation({
      messages: [{ role: "user", content: "Hello" }],
    }),
    undefined,
  );
});

test("incomplete, refused, empty and tool-call structured completions are rejected", async () => {
  const validator = (await prepareOutputValidation(request({})))!;
  const choice = completion.choices[0]!;

  for (const changes of [
    { finish_reason: "length" },
    { finish_reason: "content_filter" },
    { message: { ...choice.message, refusal: "private refusal" } },
    { message: { ...choice.message, content: null } },
    {
      message: {
        ...choice.message,
        tool_calls: [
          {
            id: "x",
            type: "function",
            function: { name: "tool", arguments: "{}" },
          },
        ],
      },
    },
  ])
    await assert.rejects(
      validator.completion({
        ...completion,
        choices: [{ ...choice, ...changes }],
      } as typeof completion),
      code("schema_output_invalid"),
    );

  await assert.rejects(
    validator.completion({ ...completion, choices: [] }),
    code("schema_output_invalid"),
  );
});

test(
  "expensive regex validation is bounded while the main event loop remains responsive",
  { timeout: 5000 },
  async () => {
    let responsive = false;
    const timer = setTimeout(() => {
      responsive = true;
    }, 20);

    try {
      await assert.rejects(
        runSchemaJob({
          schema: JSON.stringify({ type: "string", pattern: "^(a+)+$" }),
          content: JSON.stringify("a".repeat(100) + "!"),
        }),
        (error) =>
          code("schema_output_limit")(error) ||
          code("schema_output_invalid")(error),
      );
      assert.equal(responsive, true);
      await runSchemaJob({
        schema: JSON.stringify({ type: "boolean" }),
        content: "true",
      });
    } finally {
      clearTimeout(timer);
    }
  },
);

test("worker deadlines, admission saturation and cancellation release bounded job capacity", async () => {
  const deadlineRunner = createSchemaJobRunner({
    maxConcurrent: 1,
    timeoutMs: 1,
  });
  const runner = createSchemaJobRunner({ maxConcurrent: 1, timeoutMs: 1500 });
  const cancelled = new AbortController();
  const first = runner({ schema: "{}" }, cancelled.signal);
  const rejection = assert.rejects(first, /Cancelled/);

  await assert.rejects(
    runner({ schema: "{}" }),
    code("schema_validation_unavailable"),
  );
  cancelled.abort(new Error("Cancelled"));
  await rejection;
  await runner({ schema: "{}" });
  await assert.rejects(deadlineRunner({ schema: "{}" }), code("schema_limit"));
});
