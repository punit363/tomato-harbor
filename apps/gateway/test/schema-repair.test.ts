import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderError } from "../src/providers/provider-error.js";
import {
  repairFixture,
  answer,
  initialInvalid,
  repairedValid,
} from "./repair.fixtures.js";

for (const stream of [false, true]) {
  for (const initial of [initialInvalid, '{"approved":true,"amount":']) {
    test(`repairs once, releases only valid content and charges both attempts; stream=${stream}, initial=${initial}`, async (t) => {
      const f = repairFixture(async (index) =>
        answer(index === 0 ? initial : repairedValid),
      );

      t.after(() => f.client.close());

      const response = await f.send(stream);
      const records = [...f.budgets.records.values()];
      const terminal = f.events.find((event) => event.kind === "request")!;
      const repairAttempts = f.events.filter(
        (event) =>
          event.kind === "attempt" && event.attemptPurpose === "schema_repair",
      );
      const prompt = JSON.parse(
        f.inputs[1]!.messages.at(-1)!.content as string,
      );

      assert.equal(response.statusCode, 200);
      assert.equal(f.inputs.length, 2);
      assert.equal(records.length, 2);
      assert.notEqual(records[0]!.id, records[1]!.id);
      assert.ok(records.every((record) => record.state === "settled"));
      assert.equal(
        records.reduce((sum, record) => sum + record.settlement!.tokens, 0n),
        24n,
      );
      assert.equal(terminal.schemaRepairStatus, "succeeded");
      assert.equal(terminal.schemaValidation, "valid");
      assert.ok(terminal.schemaRepairDurationMs! >= 0);
      assert.equal(repairAttempts.length, 1);
      assert.equal(
        f.events.filter(
          (event) =>
            event.kind === "budget" && event.attemptPurpose === "schema_repair",
        ).length,
        1,
      );
      assert.equal(
        prompt.validation_feedback,
        initial === initialInvalid ? "type" : "invalid_json",
      );
      assert.deepEqual(
        f.inputs[1]!.response_format,
        f.inputs[0]!.response_format,
      );
      assert.equal(f.inputs[1]!.max_completion_tokens, 2048);
      assert.doesNotMatch(
        JSON.stringify(f.events),
        /private-invalid-answer|invalid_answer|validation_feedback/,
      );
      assert.doesNotMatch(response.body, /private-invalid-answer/);

      if (stream) {
        assert.match(response.body, /"id":"repaired"/);
        assert.doesNotMatch(response.body, /"id":"initial"/);
        assert.match(response.body, /\[DONE\]/);
      } else
        assert.equal(response.json().choices[0].message.content, repairedValid);
    });
  }

  test(`failed repair stops after two billable generations; stream=${stream}`, async (t) => {
    const f = repairFixture(async () => answer(initialInvalid));

    t.after(() => f.client.close());

    const response = await f.send(stream);

    assert.equal(response.statusCode, 502);
    assert.equal(response.json().error.code, "schema_output_invalid");
    assert.equal(f.inputs.length, 2);
    assert.equal(f.budgets.records.size, 2);
    assert.ok(
      [...f.budgets.records.values()].every(
        (record) => record.state === "settled",
      ),
    );
    assert.equal(
      f.events.find((event) => event.kind === "request")?.schemaRepairStatus,
      "failed",
    );
    assert.doesNotMatch(response.body, /data:|private-invalid-answer/);
  });

  test(`repair admission cannot spend the remaining original reservation twice; stream=${stream}`, async (t) => {
    const f = repairFixture(undefined, 2148n);

    t.after(() => f.client.close());

    const response = await f.send(stream);

    assert.equal(response.statusCode, 429);
    assert.equal(response.json().error.code, "budget_exhausted");
    assert.equal(f.inputs.length, 1);
    assert.equal(f.budgets.records.size, 1);
    assert.equal([...f.budgets.records.values()][0]!.state, "settled");
    assert.equal(
      f.events.find((event) => event.kind === "request")?.schemaRepairStatus,
      "blocked",
    );
  });

  test(`repair transport failures do not receive a transport retry; stream=${stream}`, async (t) => {
    const f = repairFixture(async (index) => {
      if (index > 0) throw new ProviderError("provider_unavailable", true, 503);

      return answer(initialInvalid);
    });

    t.after(() => f.client.close());

    const response = await f.send(stream);
    const records = [...f.budgets.records.values()];

    assert.equal(response.statusCode, 503);
    assert.equal(f.inputs.length, 2);
    assert.equal(records.length, 2);
    assert.equal(records[0]!.state, "settled");
    assert.equal(records[1]!.state, "uncertain");
    assert.equal(
      f.events.find((event) => event.kind === "request")?.schemaRepairStatus,
      "failed",
    );
  });
}

test("repair uses the original schema snapshot, preserves output caps and disables tool selection", async (t) => {
  const f = repairFixture(async (index, input) => {
    if (index === 0) {
      input.response_format = { type: "text" };
      input.messages[0] = { role: "user", content: "provider mutation" };
    }

    return answer(index === 0 ? initialInvalid : repairedValid);
  });

  t.after(() => f.client.close());

  const response = await f.send(false, {
    max_completion_tokens: 32,
    tools: [
      {
        type: "function",
        function: { name: "get_order", parameters: { type: "object" } },
      },
    ],
    tool_choice: "required",
  });

  assert.equal(response.statusCode, 200);
  assert.equal(f.inputs[1]!.response_format?.type, "json_schema");
  assert.equal(f.inputs[1]!.messages[0]!.content, "Refund decision");
  assert.equal(f.inputs[1]!.max_completion_tokens, 32);
  assert.equal(f.inputs[1]!.tools, undefined);
  assert.equal(f.inputs[1]!.tool_choice, undefined);
});

test("oversized combined repair requests are rejected without another generation", async (t) => {
  const f = repairFixture(async () =>
    answer(JSON.stringify({ approved: "x".repeat(200000), amount: 1 })),
  );

  t.after(() => f.client.close());

  const response = await f.send(false, {
    messages: [{ role: "user", content: "x".repeat(900000) }],
  });

  assert.equal(response.statusCode, 502);
  assert.equal(response.json().error.code, "schema_output_limit");
  assert.equal(f.inputs.length, 1);
  assert.equal(f.budgets.records.size, 1);
});

for (const stream of [false, true]) {
  test(`missing initial usage remains held independently of a successful repair; stream=${stream}`, async (t) => {
    const f = repairFixture(async (index) =>
      index === 0
        ? { ...answer(initialInvalid), usage: undefined }
        : answer(repairedValid),
    );

    t.after(() => f.client.close());

    const response = await f.send(stream);
    const records = [...f.budgets.records.values()];

    assert.equal(response.statusCode, 200);
    assert.equal(f.inputs.length, 2);
    assert.equal(records[0]!.state, "uncertain");
    assert.equal(records[1]!.state, "settled");
    assert.notEqual(records[0]!.id, records[1]!.id);
  });
}
