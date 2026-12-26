import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatCompletionChunk } from "openai/resources/chat/completions";
import { validatedStream } from "../src/guardrails/schema/validated-stream.js";
import { prepareOutputValidation } from "../src/guardrails/schema/validate-output.js";
import { SchemaValidationError } from "../src/guardrails/schema/schema-error.js";
import { chunk, completion } from "./chat.fixtures.js";

const valid = [
  {
    ...chunk,
    choices: [{ index: 0, delta: { content: "{}" }, finish_reason: null }],
  },
  { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
  { ...chunk, choices: [], usage: completion.usage },
] as ChatCompletionChunk[];
const source = async function* (chunks: ChatCompletionChunk[]) {
  yield* chunks;
};
const validator = () =>
  prepareOutputValidation({
    messages: [{ role: "user", content: "Hello" }],
    response_format: {
      type: "json_schema",
      json_schema: { name: "result", schema: { type: "object" } },
    },
  });

test("structured streams buffer through usage/validation and replay the original events unchanged", async () => {
  const guard = (await validator())!;
  let ended = false;
  const input = async function* () {
    yield* valid;
    ended = true;
  };
  const result: ChatCompletionChunk[] = [];

  for await (const event of validatedStream(
    input(),
    guard,
    new AbortController().signal,
  )) {
    assert.equal(ended, true);
    result.push(event);
  }

  assert.deepEqual(result, valid);
});

test("missing terminals, refusals, tool calls, mismatched IDs and late content cannot escape the buffer", async () => {
  const guard = (await validator())!;
  const invalid = [
    [],
    [valid[0]!],
    [{ ...valid[0]!, id: "different" }, ...valid.slice(1)],
    [valid[0]!, valid[1]!, valid[0]!],
    [
      {
        ...chunk,
        choices: [
          {
            index: 0,
            delta: { refusal: "private-refusal" },
            finish_reason: "stop",
          },
        ],
      },
    ],
    [
      {
        ...chunk,
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "x",
                  type: "function",
                  function: { name: "tool", arguments: "{}" },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      },
    ],
  ] as ChatCompletionChunk[][];

  for (const events of invalid) {
    let yielded = 0;

    await assert.rejects(
      async () => {
        for await (const event of validatedStream(
          source(events),
          guard,
          new AbortController().signal,
        ))
          yielded += event.choices.length + 1;
      },
      (error) =>
        error instanceof SchemaValidationError &&
        error.code === "schema_output_invalid",
    );
    assert.equal(yielded, 0);
  }
});

test("oversized structured streams close the upstream iterator without yielding partial output", async () => {
  const guard = (await validator())!;
  let closed = false;
  const input = async function* () {
    try {
      yield {
        ...chunk,
        choices: [
          {
            index: 0,
            delta: { content: "x".repeat(1_048_577) },
            finish_reason: null,
          },
        ],
      };
    } finally {
      closed = true;
    }
  };

  await assert.rejects(
    async () => {
      for await (const event of validatedStream(
        input(),
        guard,
        new AbortController().signal,
      ))
        assert.fail(`Partial ${event.object} event escaped`);
    },
    (error) =>
      error instanceof SchemaValidationError &&
      error.code === "schema_output_limit",
  );
  assert.equal(closed, true);
});
