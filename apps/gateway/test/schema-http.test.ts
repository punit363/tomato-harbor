import assert from "node:assert/strict";
import { test } from "node:test";
import { request as sendHttp } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import {
  chatFixture,
  fakeProvider,
  completion,
  chunk,
} from "./chat.fixtures.js";
import { liveBudgetStore } from "./live-budget.fixtures.js";
import type { TraceEvent } from "@tomato/contracts";

const response_format = {
  type: "json_schema",
  json_schema: {
    name: "decision",
    schema: {
      type: "object",
      properties: { approved: { type: "boolean" }, amount: { type: "number" } },
      required: ["approved", "amount"],
      additionalProperties: false,
    },
  },
};
const setup = (content = '{"approved":true,"amount":250}', finish = "stop") => {
  const budgets = liveBudgetStore();
  const events: TraceEvent[] = [];
  let calls = 0;
  const f = chatFixture(
    [
      fakeProvider({
        complete: async () => {
          calls += 1;

          return {
            ...completion,
            choices: [
              {
                ...completion.choices[0]!,
                finish_reason: finish,
                message: { ...completion.choices[0]!.message, content },
              },
            ],
          } as typeof completion;
        },
        stream: async function* () {
          calls += 1;

          yield {
            ...chunk,
            choices: [
              {
                index: 0,
                delta: { role: "assistant", content: content.slice(0, 5) },
                finish_reason: null,
              },
            ],
          };
          yield {
            ...chunk,
            choices: [
              {
                index: 0,
                delta: { content: content.slice(5) },
                finish_reason: null,
              },
            ],
          };
          yield {
            ...chunk,
            choices: [{ index: 0, delta: {}, finish_reason: finish as "stop" }],
          };
          yield { ...chunk, choices: [], usage: completion.usage };
        },
      }),
    ],
    false,
    undefined,
    undefined,
    60,
    budgets.store,
    undefined,
    { emit: (event) => events.push(event) },
  );
  const chat = (extra: Record<string, unknown> = {}) =>
    f.client.request({
      url: "/v1/chat/completions",
      method: "POST",
      headers: f.headers,
      payload: {
        model: "auto",
        messages: [{ role: "user", content: "Refund decision" }],
        response_format,
        ...extra,
      },
    });

  return { ...f, chat, budgets, events, calls: () => calls };
};

for (const stream of [false, true]) {
  test(`valid schema responses preserve wire output and settle usage; stream=${stream}`, async (t) => {
    const f = setup();

    t.after(() => f.client.close());

    const response = await f.chat({
      stream,
      ...(stream ? { stream_options: { include_usage: true } } : {}),
    });
    const records = [...f.budgets.records.values()];
    const terminal = f.events.find((event) => event.kind === "request")!;

    assert.equal(response.statusCode, 200);
    assert.equal(records.length, 1);
    assert.equal(records[0]!.state, "settled");
    assert.equal(terminal.schemaValidation, "valid");
    assert.equal(terminal.schemaValidatorVersion, "ajv8-draft7-v1");

    if (stream) {
      const events = response.body
        .split("\n\n")
        .filter(Boolean)
        .map((line) => line.slice(6));
      const chunks = events.slice(0, -1).map((event) => JSON.parse(event));

      assert.equal(events.at(-1), "[DONE]");
      assert.equal(
        chunks
          .flatMap((value) => value.choices)
          .map((choice) => choice.delta.content ?? "")
          .join(""),
        '{"approved":true,"amount":250}',
      );
      assert.equal(chunks.at(-1).usage.total_tokens, 12);
    } else
      assert.equal(
        response.json().choices[0].message.content,
        '{"approved":true,"amount":250}',
      );
  });

  for (const content of [
    '{"approved":"private-invalid-output","amount":250}',
    '{"approved":true,"amount":',
  ]) {
    test(`invalid structured output is never returned but remains billable; stream=${stream}, content=${content}`, async (t) => {
      const f = setup(content);

      t.after(() => f.client.close());

      const response = await f.chat({ stream });
      const record = [...f.budgets.records.values()][0]!;

      assert.equal(response.statusCode, 502);
      assert.equal(response.json().error.code, "schema_output_invalid");
      assert.equal(record.state, "settled");
      assert.equal(record.settlement?.tokens, 12n);
      assert.equal(f.calls(), 2);
      assert.equal(f.budgets.records.size, 2);
      assert.ok(
        [...f.budgets.records.values()].every(
          (item) => item.state === "settled",
        ),
      );
      assert.doesNotMatch(
        response.body,
        /private-invalid-output|data:|\[DONE\]/,
      );
      assert.equal(
        f.events.find((event) => event.kind === "request")?.schemaValidation,
        "invalid_output",
      );
      assert.doesNotMatch(
        JSON.stringify(f.events),
        /private-invalid-output|approved|properties/,
      );
    });
  }
}

test("invalid schema admission performs no paid work and returns safe metadata", async (t) => {
  const f = setup();

  t.after(() => f.client.close());

  const result = await f.chat({
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "private-name",
        schema: { type: "private-invalid-type" },
      },
    },
  });

  assert.equal(result.statusCode, 400);
  assert.equal(result.json().error.code, "schema_invalid");
  assert.equal(f.calls(), 0);
  assert.equal(f.budgets.records.size, 0);
  assert.equal(
    f.events.find((event) => event.kind === "request")?.schemaValidation,
    "invalid_schema",
  );
  assert.doesNotMatch(
    result.body + JSON.stringify(f.events),
    /private-name|private-invalid-type/,
  );
});

test("truncated structured streams fail after consuming usage without emitting SSE", async (t) => {
  const f = setup('{"approved":true,"amount":250}', "length");

  t.after(() => f.client.close());

  const result = await f.chat({ stream: true });

  assert.equal(result.statusCode, 502);
  assert.equal([...f.budgets.records.values()][0]!.state, "settled");
  assert.doesNotMatch(result.body, /data:|approved/);
});

test("disconnect during schema compilation cannot proceed to routing or inference", async (t) => {
  const f = setup();
  const address = await f.client.baseURL();
  const body = JSON.stringify({
    model: "auto",
    messages: [{ role: "user", content: "Hello" }],
    response_format,
  });

  t.after(() => f.client.close());

  await new Promise<void>((resolve) => {
    const req = sendHttp(address + "/v1/chat/completions", {
      method: "POST",
      headers: {
        ...f.headers,
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
      },
    });

    req.once("error", () => resolve());
    req.end(body);
    setTimeout(() => req.destroy(), 5);
  });
  await sleep(100);

  assert.equal(f.calls(), 0);
  assert.equal(f.budgets.records.size, 0);
});

test("buffer overflow retains uncertain usage instead of releasing accepted provider work", async (t) => {
  const f = setup("x".repeat(1_048_577));

  t.after(() => f.client.close());

  const result = await f.chat({ stream: true });

  assert.equal(result.statusCode, 502);
  assert.equal(result.json().error.code, "schema_output_limit");
  assert.equal([...f.budgets.records.values()][0]!.state, "uncertain");
  assert.doesNotMatch(result.body, /data:|\[DONE\]/);
});

test("invalid structured answers are not retried against another provider", async (t) => {
  let alternateCalls = 0;
  const f = chatFixture([
    fakeProvider(),
    fakeProvider({
      name: "gemini",
      model: "gemini-model",
      complete: async () => {
        alternateCalls += 1;

        return completion;
      },
    }),
  ]);

  t.after(() => f.client.close());

  const result = await f.client.request({
    url: "/v1/chat/completions",
    method: "POST",
    headers: f.headers,
    payload: {
      model: "auto",
      messages: [{ role: "user", content: "Hello" }],
      response_format,
    },
  });

  assert.equal(result.statusCode, 502);
  assert.equal(result.json().error.code, "schema_output_invalid");
  assert.equal(alternateCalls, 0);
});
