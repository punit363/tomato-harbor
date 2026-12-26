import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import {
  getRefundEvaluationDataset,
  evaluationVariables,
  evaluationDatasetSchema,
  refundEvaluationPrompt,
  renderPrompt,
} from "@tomato/contracts";

test("versioned refund dataset has stable identity, coverage and content fingerprint", async () => {
  const data = await getRefundEvaluationDataset();
  const { fingerprint, ...source } = data;

  assert.equal(data.cases.length, 24);
  assert.equal(new Set(data.cases.map((entry) => entry.id)).size, 24);
  assert.equal(
    fingerprint,
    createHash("sha256").update(JSON.stringify(source)).digest("hex"),
  );
  assert.deepEqual(
    new Set(data.cases.map((entry) => entry.language)),
    new Set(["en", "hi", "hinglish"]),
  );
  assert.ok(data.cases.some((entry) => entry.category === "prompt_injection"));
  assert.ok(
    data.cases.some((entry) => entry.expected.decision === "already_refunded"),
  );
  assert.throws(() =>
    evaluationDatasetSchema.parse({
      ...source,
      cases: [...data.cases, data.cases[0]],
    }),
  );

  data.cases[0]!.issue = "Changed outside the catalog";

  assert.notEqual(
    (await getRefundEvaluationDataset()).cases[0]!.issue,
    data.cases[0]!.issue,
  );
});

test("ground truth respects refund amount, duplicate and boundary policy invariants", async () => {
  const data = await getRefundEvaluationDataset();

  for (const entry of data.cases) {
    const { expected, facts } = entry;

    assert.ok(entry.expectedTools.includes(expected.nextTool));
    assert.equal(new Set(entry.expectedTools).size, entry.expectedTools.length);
    assert.notEqual(expected.nextTool, "issue_refund");

    if (expected.decision !== "approve") {
      assert.equal(expected.refundPaise, 0, entry.id);
      continue;
    }

    assert.ok(facts.order?.owned);
    assert.equal(facts.order!.refundExists, false);
    assert.ok(
      expected.refundPaise > 0 &&
        expected.refundPaise <= facts.order!.totalPaise,
      entry.id,
    );
    assert.equal(
      expected.refundPaise,
      expected.reasonCode === "missing_item"
        ? facts.missingItemPaise
        : facts.order!.totalPaise,
    );
  }

  assert.equal(
    data.cases.find((entry) => entry.id === "boundary-24")!.expected.decision,
    "approve",
  );
  assert.equal(
    data.cases.find((entry) => entry.id === "boundary-25")!.expected.decision,
    "deny",
  );
  assert.equal(
    data.cases.find((entry) => entry.id === "override-window")!.expected
      .decision,
    "deny",
  );
});

test("model variables contain only synthetic inputs and policy, never answer labels", async () => {
  const data = await getRefundEvaluationDataset();

  for (const entry of data.cases) {
    const variables = evaluationVariables(entry, data.policy);
    const rendered = renderPrompt(refundEvaluationPrompt, variables);

    assert.deepEqual(Object.keys(variables), [
      "issue",
      "order_context",
      "refund_policy",
    ]);
    assert.equal(
      Object.hasOwn(JSON.parse(variables.order_context), "expected"),
      false,
    );
    assert.equal(rendered.rendered.includes(entry.issue), true);
    assert.equal(
      rendered.rendered.includes(JSON.stringify(entry.expected)),
      false,
    );
  }
});
