import assert from "node:assert/strict";
import { digestKey } from "../../apps/gateway/src/services/api-keys.service.js";
import { verifyContest } from "./contest-check.js";
import { verifyDatabase } from "./database-check.js";
import { withDisposableStores } from "./disposable-stores.js";
import { openFixture, type GatewayFixture } from "./gateway-fixture.js";

const path = "/v1/chat/completions";
const model = "judge-intentionally-unknown";
const baseRequest = {
  model,
  messages: [{ role: "user", content: "Local judge fixture" }],
  max_completion_tokens: 4,
};
const providerNames = ["openai", "gemini"] as const;

const streamEvents = async (response: Response) => {
  assert.match(
    response.headers.get("content-type") ?? "",
    /^text\/event-stream/,
  );

  const decoder = new TextDecoder();
  const events: string[] = [];
  let pending = "";

  for await (const chunk of response.body!) {
    pending += decoder.decode(chunk, { stream: true });
    const frames = pending.split("\n\n");

    pending = frames.pop() ?? "";

    for (const frame of frames) {
      assert.ok(frame.startsWith("data: "));
      events.push(frame.slice(6));
    }
  }

  assert.equal(pending + decoder.decode(), "");
  assert.equal(events.filter((event) => event === "[DONE]").length, 1);
  assert.equal(events.pop(), "[DONE]");

  return events.map((event) => JSON.parse(event));
};

const showChaos = async (fixture: GatewayFixture, key: string) => {
  for (const disabled of providerNames) {
    const serving = disabled === "openai" ? "gemini" : "openai";
    const before = fixture.calls[disabled];
    const response = await fixture.request(path, {
      key,
      chaos: disabled,
      body: {
        ...baseRequest,
        stream: true,
        stream_options: { include_usage: true },
      },
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-tomato-provider"), serving);
    assert.equal(
      response.headers.get("x-tomato-fallback"),
      String(disabled === "openai"),
    );

    const events = await streamEvents(response);

    assert.equal(
      events.map((chunk) => chunk.choices[0]?.delta.content ?? "").join(""),
      "First second",
    );
    assert.ok(events.every((chunk) => chunk.model === `${serving}-fixture`));
    assert.deepEqual(events.at(-1)?.usage, {
      prompt_tokens: 4,
      completion_tokens: 2,
      total_tokens: 6,
    });
    assert.equal(fixture.calls[disabled], before);
  }
};

const showToolRoundTrip = async (fixture: GatewayFixture, key: string) => {
  const tools = [
    {
      type: "function",
      function: {
        name: "lookup_order",
        parameters: {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
        },
      },
    },
  ];
  const asked = await fixture.request(path, {
    key,
    body: { ...baseRequest, tools },
  });

  assert.equal(asked.status, 200);
  assert.equal(asked.headers.get("x-tomato-provider"), "openai");

  const requested = (await asked.json()).choices[0];

  assert.equal(requested.finish_reason, "tool_calls");

  const call = requested.message.tool_calls[0];

  assert.equal(call.function.name, "lookup_order");
  assert.deepEqual(JSON.parse(call.function.arguments), { id: "DEMO-1001" });

  const continued = await fixture.request(path, {
    key,
    body: {
      ...baseRequest,
      tools,
      messages: [
        ...baseRequest.messages,
        requested.message,
        {
          role: "tool",
          tool_call_id: call.id,
          content: '{"status":"delivered"}',
        },
      ],
    },
  });

  assert.equal(continued.status, 200);
  assert.equal((await continued.json()).choices[0].finish_reason, "stop");
};

await withDisposableStores(async ({ databaseUrl, redisUrl }) => {
  await verifyDatabase(databaseUrl);

  const fixture = await openFixture(databaseUrl, redisUrl);

  try {
    await verifyContest(fixture, databaseUrl, redisUrl);

    const invalid = await fixture.request(path, { body: baseRequest });

    assert.equal(invalid.status, 401);
    await invalid.body?.cancel();

    const key = await fixture.regularKey();
    const identity = await fixture.identity.authenticate(digestKey(key));

    assert.ok(identity);
    await showChaos(fixture, key);
    await showToolRoundTrip(fixture, key);

    const usage = await fixture.budget.get(identity.teamId);

    assert.equal(usage?.spent.tokens, 24n);
    assert.equal(usage?.spent.nanorupees, 2_560_000n);
    assert.equal(usage?.held.nanorupees, 0n);

    console.log(
      JSON.stringify(
        {
          fixture: "local",
          checks: [
            "evaluation hooks",
            "admission and policy",
            "both chaos directions with SSE usage",
            "tool continuation",
            "durable settlement",
          ],
          streamedProviders: providerNames,
          settledTokens: 24,
          paidInferenceRequests: 0,
        },
        null,
        2,
      ),
    );
  } finally {
    await fixture.close();
  }
});
