import assert from "node:assert/strict";
import { test } from "node:test";
import OpenAI from "openai";
import { chatInput, completion, fakeProvider } from "./chat.fixtures.js";
import {
  attributionFixture,
  answeringProvider,
  failingProvider,
  hash,
} from "./response-attribution.fixtures.js";

for (const stream of [false, true]) {
  for (const preferred of ["openai", "gemini"] as const) {
    test(`stream=${stream}: ${preferred} failure reports the alternate provider with separate accounting`, async (t) => {
      const actual = preferred === "openai" ? "gemini" : "openai";
      const f = attributionFixture([
        failingProvider(preferred),
        answeringProvider(actual),
      ]);

      t.after(() => f.client.close());

      const response = await f.send({ ...chatInput, stream });
      const terminal = f.events.find((event) => event.kind === "request")!;
      const attempts = f.events.filter((event) => event.kind === "attempt");
      const confirmed = [...f.budgets.records.values()].filter(
        (record) => record.state === "settled",
      );

      assert.equal(response.statusCode, 200);
      assert.equal(response.headers["x-tomato-provider"], actual);
      assert.equal(
        response.headers["x-tomato-model-hash"],
        hash(`${actual}-model`),
      );
      assert.equal(
        response.headers["x-tomato-response-model-hash"],
        hash(`${actual}-reported-version`),
      );
      assert.equal(response.headers["x-tomato-fallback"], "true");
      assert.equal(response.headers["x-tomato-route-attempts"], "2");
      assert.equal(terminal.provider, actual);
      assert.equal(terminal.preferredProvider, preferred);
      assert.equal(terminal.requestedModelHash, hash("auto"));
      assert.equal(terminal.preferredModelHash, hash(`${preferred}-model`));
      assert.equal(terminal.modelHash, hash(`${actual}-model`));
      assert.equal(
        terminal.responseModelHash,
        hash(`${actual}-reported-version`),
      );
      assert.equal(terminal.fallback, true);
      assert.equal(terminal.fallbackAttempted, true);
      assert.equal(terminal.routeAttempts, 2);
      assert.equal(terminal.status, "success");
      assert.deepEqual(
        attempts.map((event) => [event.provider, event.fallback, event.status]),
        [
          [preferred, false, "error"],
          [preferred, false, "error"],
          [actual, true, "success"],
        ],
      );
      assert.equal(
        attempts.at(-1)?.responseModelHash,
        terminal.responseModelHash,
      );
      assert.ok(
        attempts.every((event) => event.requestedModelHash === hash("auto")),
      );
      assert.ok(
        attempts.every((event) => event.preferredProvider === preferred),
      );
      assert.equal(confirmed.length, 1);
      assert.equal(confirmed[0]?.settlement?.tokens, 12n);
      assert.equal(
        [...f.budgets.records.values()].filter(
          (record) => record.state === "uncertain",
        ).length,
        2,
      );
      assert.equal(f.budgets.spentTokens(), 12n);
      assert.doesNotMatch(
        JSON.stringify(f.events),
        /reported-version|openai-model|gemini-model/,
      );

      if (stream) {
        assert.match(response.body, /\[DONE\]/);
        assert.ok(response.body.includes(`${actual}-reported-version`));
      } else {
        assert.equal(response.json().model, `${actual}-reported-version`);
        assert.deepEqual(response.json().usage, completion.usage);
      }
    });
  }
}

test("explicit models retain their preferred provider; unknown model contents are hashed in traces", async (t) => {
  const f = attributionFixture([
    answeringProvider("openai"),
    answeringProvider("gemini"),
  ]);

  t.after(() => f.client.close());

  for (const [model, provider] of [
    ["gemini-model", "gemini"],
    ["private@example.com", "openai"],
  ]) {
    const response = await f.send({ ...chatInput, model });
    const terminal = f.events.find(
      (event) =>
        event.kind === "request" &&
        event.requestId === response.headers["x-request-id"],
    )!;

    assert.equal(response.headers["x-tomato-provider"], provider);
    assert.equal(response.headers["x-tomato-fallback"], "false");
    assert.equal(response.headers["x-tomato-route-attempts"], "1");
    assert.equal(terminal.preferredProvider, provider);
    assert.equal(terminal.requestedModelHash, hash(model!));
    assert.equal(terminal.fallbackAttempted, false);
  }

  assert.doesNotMatch(JSON.stringify(f.events), /private@example/);
});

test("same-provider retry recovery does not count as provider fallback", async (t) => {
  let calls = 0;
  const failing = failingProvider();
  const f = attributionFixture([
    fakeProvider({
      complete: async (input, signal) => {
        calls += 1;

        return calls === 1 ? failing.complete(input, signal) : completion;
      },
    }),
    answeringProvider("gemini"),
  ]);

  t.after(() => f.client.close());

  const response = await f.send();
  const terminal = f.events.find((event) => event.kind === "request")!;

  assert.equal(calls, 2);
  assert.equal(response.headers["x-tomato-provider"], "openai");
  assert.equal(response.headers["x-tomato-fallback"], "false");
  assert.equal(terminal.routeAttempts, 1);
  assert.equal(terminal.fallbackAttempted, false);
  assert.equal(f.events.filter((event) => event.kind === "attempt").length, 2);
});

test("concurrent requests keep explicit routing, hashes and terminal attribution isolated", async (t) => {
  const f = attributionFixture([
    answeringProvider("openai"),
    answeringProvider("gemini"),
  ]);
  const models = [
    "openai-model",
    "gemini-model",
    "openai-model",
    "gemini-model",
  ];

  t.after(() => f.client.close());

  const responses = await Promise.all(
    models.map((model) => f.send({ ...chatInput, model })),
  );

  for (const [index, response] of responses.entries()) {
    const provider = models[index]!.startsWith("openai") ? "openai" : "gemini";
    const terminal = f.events.find(
      (event) =>
        event.kind === "request" &&
        event.requestId === response.headers["x-request-id"],
    )!;

    assert.equal(response.headers["x-tomato-provider"], provider);
    assert.equal(terminal.provider, provider);
    assert.equal(terminal.requestedModelHash, hash(models[index]!));
    assert.equal(terminal.modelHash, hash(models[index]!));
    assert.equal(terminal.routeAttempts, 1);
  }
});

for (const stream of [false, true]) {
  test(`official OpenAI SDK reads attribution headers without changing stream=${stream} response parsing`, async (t) => {
    const gemini = answeringProvider("gemini");
    const original = gemini.stream;

    gemini.stream = async function* (request, signal) {
      for await (const event of original(request, signal)) {
        yield event.choices.length
          ? {
              ...event,
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "call-order",
                        type: "function",
                        function: {
                          name: "get_order",
                          arguments: '{"orderId":"193"}',
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            }
          : event;
      }
    };

    const f = attributionFixture([failingProvider(), gemini]);
    const sdk = new OpenAI({
      apiKey: f.key,
      baseURL: `${await f.client.baseURL()}/v1`,
      maxRetries: 0,
    });

    t.after(() => f.client.close());

    if (stream) {
      const { data, response } = await sdk.chat.completions
        .create({
          ...chatInput,
          stream: true,
          stream_options: { include_usage: true },
        })
        .withResponse();
      const chunks = [];

      for await (const event of data) chunks.push(event);

      assert.equal(response.headers.get("x-tomato-provider"), "gemini");
      assert.equal(response.headers.get("x-tomato-fallback"), "true");
      assert.equal(chunks[0]?.model, "gemini-reported-version");
      assert.equal(
        chunks[0]?.choices[0]?.delta.tool_calls?.[0]?.function?.name,
        "get_order",
      );
      assert.equal(chunks.at(-1)?.usage?.total_tokens, 12);
    } else {
      const { data, response } = await sdk.chat.completions
        .create({ ...chatInput, stream: false })
        .withResponse();

      assert.equal(response.headers.get("x-tomato-provider"), "gemini");
      assert.equal(response.headers.get("x-tomato-fallback"), "true");
      assert.equal(data.model, "gemini-reported-version");
      assert.equal(data.usage?.total_tokens, 12);
    }
  });
}
