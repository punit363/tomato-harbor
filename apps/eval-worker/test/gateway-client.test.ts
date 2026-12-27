import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  getRefundEvaluationDataset,
  refundEvaluationPrompt,
} from "@tomato/contracts";
import { executeEvaluationCase } from "../src/gateway-client.js";

const fixture = async () => {
  const dataset = await getRefundEvaluationDataset();
  const input = {
    origin: "https://gateway.example.test",
    apiKey: "synthetic-worker-secret",
    template: refundEvaluationPrompt,
    entry: dataset.cases[0]!,
    policy: dataset.policy,
    target: { provider: "openai" as const, model: "test-model" },
    maxOutputTokens: 128,
    signal: new AbortController().signal,
  };
  const headers = {
    "x-request-id": randomUUID(),
    "x-tomato-provider": "openai",
    "x-tomato-model-hash": createHash("sha256")
      .update("test-model")
      .digest("hex"),
    "x-tomato-fallback": "false",
    "x-tomato-cache": "BYPASS",
    "x-tomato-eval-cost-status": "confirmed",
    "x-tomato-eval-cost-nanorupees": "123",
    "x-tomato-eval-pricing-version": "synthetic-price-v1",
  };
  const body = {
    choices: [
      {
        finish_reason: "stop",
        message: { content: JSON.stringify(input.entry.expected) },
      },
    ],
    usage: {
      prompt_tokens: 10,
      completion_tokens: 2,
      total_tokens: 12,
      prompt_tokens_details: { cached_tokens: 0 },
    },
  };

  return { input, headers, body };
};

test("worker uses the pinned gateway contract without leaking ground truth into inputs", async () => {
  const f = await fixture();
  const result = await executeEvaluationCase(f.input, async (url, init) => {
    assert.equal(url.pathname, "/v1/chat/completions");
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).get("x-tomato-eval"), "pinned");
    assert.equal(
      new Headers(init.headers).get("x-tomato-eval-provider"),
      "openai",
    );

    const body = JSON.parse(init.body as string);

    assert.equal(body.model, "test-model");
    assert.equal(body.stream, false);
    assert.equal(body.max_completion_tokens, 128);
    assert.equal(body.reasoning_effort, undefined);
    assert.equal(body.response_format.type, "json_schema");
    assert.deepEqual(
      body.messages.map((message: { role: string }) => message.role),
      ["system", "user"],
    );
    assert.ok(body.messages[0].content.includes(f.input.entry.issue));
    assert.equal(
      body.messages[1].content,
      "Evaluate the synthetic refund case above and return the JSON decision.",
    );
    assert.equal(body.tools, undefined);
    assert.equal(
      (init.body as string).includes(JSON.stringify(f.input.entry.expected)),
      false,
    );

    return new Response(JSON.stringify(f.body), { headers: f.headers });
  });

  assert.equal(result.status, "succeeded");
  assert.deepEqual(result.prediction, f.input.entry.expected);
  assert.equal(result.costNanorupees, "123");
  assert.equal(result.pricingVersion, "synthetic-price-v1");
  assert.deepEqual(result.usage, {
    prompt_tokens: 10,
    completion_tokens: 2,
    total_tokens: 12,
  });
  assert.equal(
    JSON.stringify(result).includes("synthetic-worker-secret"),
    false,
  );
});

test("Gemini 3.1 Flash-Lite pins minimal reasoning for the bounded evaluation", async () => {
  const f = await fixture();
  const model = "gemini-3.1-flash-lite";
  const headers = {
    ...f.headers,
    "x-tomato-provider": "gemini",
    "x-tomato-model-hash": createHash("sha256").update(model).digest("hex"),
  };

  const result = await executeEvaluationCase(
    { ...f.input, target: { provider: "gemini", model } },
    async (_url, init) => {
      const body = JSON.parse(init.body as string);

      assert.equal(body.reasoning_effort, "minimal");
      assert.equal(body.max_completion_tokens, f.input.maxOutputTokens);

      return new Response(JSON.stringify(f.body), { headers });
    },
  );

  assert.equal(result.status, "succeeded");
});

test("provider/cache mismatches and invalid output cannot become successful evaluation results", async () => {
  const f = await fixture();

  for (const fields of [
    { "x-tomato-provider": "gemini" },
    { "x-tomato-cache": "HIT" },
    { "x-tomato-fallback": "true" },
  ]) {
    const result = await executeEvaluationCase(
      f.input,
      async () =>
        new Response(JSON.stringify(f.body), {
          headers: { ...f.headers, ...fields },
        }),
    );

    assert.equal(result.errorCode, "configuration_mismatch");
    assert.equal(result.prediction, null);
  }

  const bad = await executeEvaluationCase(
    f.input,
    async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: "stop",
              message: { content: '{"customer_email":"private@example.test"}' },
            },
          ],
        }),
        { headers: f.headers },
      ),
  );

  assert.equal(bad.errorCode, "invalid_response");
  assert.equal(JSON.stringify(bad).includes("private@example.test"), false);
  assert.equal(bad.costNanorupees, "123");
});

test("network failures and missing accounting retain unknown cost; raw error bodies are discarded", async () => {
  const f = await fixture();
  const unknown = await executeEvaluationCase(f.input, async () => {
    throw new Error("private upstream payload");
  });

  assert.equal(unknown.status, "uncertain");
  assert.equal(unknown.costNanorupees, null);
  assert.equal(JSON.stringify(unknown).includes("private"), false);

  const rejected = await executeEvaluationCase(
    f.input,
    async () =>
      new Response("private provider diagnostics", {
        status: 429,
        headers: { "x-request-id": randomUUID() },
      }),
  );

  assert.equal(rejected.status, "failed");
  assert.equal(rejected.costStatus, "unknown");
  assert.equal(rejected.costNanorupees, null);
  assert.equal(JSON.stringify(rejected).includes("private"), false);
});

test("local rendering failures are rejected before transport and carry zero confirmed cost", async () => {
  const f = await fixture();
  let submitted = false;
  const result = await executeEvaluationCase(
    { ...f.input, template: "Invalid {{missing}}" },
    async () => {
      submitted = true;
      throw new Error();
    },
  );

  assert.equal(submitted, false);
  assert.equal(result.status, "failed");
  assert.equal(result.errorCode, "configuration_mismatch");
  assert.equal(result.costNanorupees, "0");
});
