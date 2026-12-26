import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getRefundEvaluationDataset,
  type EvaluationResult,
} from "@tomato/contracts";
import { evaluationFixture, evaluationKey } from "./evaluation.fixtures.js";

const verify = process.env.VECTOR_COMPONENT_TEST_URL ? test : test.skip;

verify(
  "report reads are tenant-scoped, accurate across all cases and show unknown costs explicitly",
  async (t) => {
    const f = await evaluationFixture();

    t.after(f.cleanup);

    const id = await f.create();
    const data = await getRefundEvaluationDataset();
    const claim = (await f.store.claim(id, evaluationKey()))!;

    assert.equal(await f.store.report(f.other.id, id), undefined);
    assert.equal((await f.store.report(f.team.id, id))!.accuracy, null);

    for (;;) {
      const row = await f.store.nextCase(id, claim.token);

      if (!row) break;

      const expected = data.cases.find(
        (entry) => entry.id === row.caseId,
      )!.expected;
      const result: EvaluationResult = {
        status: "succeeded",
        prediction:
          row.caseIndex === 0
            ? { ...expected, refundPaise: expected.refundPaise + 1 }
            : expected,
        durationMs: 100,
        usage: null,
        requestId: null,
        costStatus: "unknown",
        costNanorupees: null,
        pricingVersion: null,
        errorCode: null,
      };

      assert.equal(
        await f.store.record(id, claim.token, row.caseIndex, result),
        true,
      );
    }

    await f.store.finish(id, claim.token);

    const report = (await f.store.report(f.team.id, id))!;

    assert.equal(report.correct, 23);
    assert.equal(report.accuracy, 23 / 24);
    assert.deepEqual(report.cases[0]!.mismatchedFields, ["refundPaise"]);
    assert.equal(report.groups[0]!.cost.totalNanorupees, null);
    assert.equal(report.groups[0]!.latency.meanMs, 100);

    await f.database.db.team.update({
      where: { id: f.team.id },
      data: { active: false },
    });

    assert.equal(await f.store.report(f.team.id, id), undefined);
  },
);
