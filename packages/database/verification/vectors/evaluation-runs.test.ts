import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  refundEvaluationPrompt,
  type EvaluationResult,
} from "@tomato/contracts";
import { createIdentityStore } from "../../src/index.js";
import { evaluationFixture, evaluationKey } from "./evaluation.fixtures.js";

const verify = process.env.VECTOR_COMPONENT_TEST_URL ? test : test.skip;
const success: EvaluationResult = {
  status: "succeeded",
  prediction: {
    decision: "approve",
    refundPaise: 20000,
    reasonCode: "missing_item",
    nextTool: "check_refund_eligibility",
  },
  usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
  requestId: randomUUID(),
  durationMs: 20,
  costStatus: "confirmed",
  costNanorupees: "123",
  pricingVersion: "synthetic-v1",
  errorCode: null,
};

verify(
  "evaluation creation is idempotent, bounded, snapshot-pinned and tenant isolated",
  async (t) => {
    const f = await evaluationFixture();

    t.after(f.cleanup);

    const input = f.input();
    const results = await Promise.all([
      f.store.create(f.team.id, f.team.keys[0]!.id, input),
      f.store.create(f.team.id, f.team.keys[0]!.id, input),
    ]);

    assert.equal(
      new Set(
        results.map((result) =>
          typeof result === "string" ? result : result.id,
        ),
      ).size,
      1,
    );
    assert.equal(
      results.filter((result) => typeof result !== "string" && result.created)
        .length,
      1,
    );
    assert.equal(
      await f.store.create(f.team.id, f.team.keys[0]!.id, {
        ...input,
        maxOutputTokens: 256,
      }),
      "conflict",
    );

    const id = (results[0] as { id: string }).id;

    assert.equal((await f.store.get(f.team.id, id))?.totalCases, 24);
    assert.equal(await f.store.get(f.other.id, id), undefined);
    assert.equal(await f.store.results(f.other.id, id), undefined);
    assert.equal(
      await f.store.create(f.team.id, f.other.keys[0]!.id, f.input()),
      "team_unavailable",
    );
    assert.equal(
      await f.store.create(f.team.id, f.team.keys[0]!.id, {
        ...f.input(),
        promptVersions: [9],
      }),
      "missing_prompt",
    );

    await f.create();

    assert.equal(
      await f.store.create(f.team.id, f.team.keys[0]!.id, f.input()),
      "limited",
    );
    assert.ok((await f.store.dispatchable()).some((run) => run.id === id));

    await f.store.notified(id);

    assert.equal(
      (await f.store.dispatchable()).some((run) => run.id === id),
      false,
    );

    await f.prompts.setProduction!(f.team.id, "refund", {
      version: 2,
      expectedRevision: 1,
    });

    const claim = await f.store.claim(id, evaluationKey());

    assert.equal(
      claim?.definition.prompts[0]?.template,
      refundEvaluationPrompt,
    );
    assert.equal(
      (await f.store.results(f.team.id, id))?.items[0]?.costNanorupees,
      null,
    );

    await f.database.db.team.update({
      where: { id: f.team.id },
      data: { active: false },
    });

    assert.equal(await f.store.get(f.team.id, id), undefined);
    assert.equal(await f.store.heartbeat(id, claim!.token), false);
  },
);

verify(
  "worker lease fencing preserves results, revokes prior credentials and never replays interrupted calls",
  async (t) => {
    const f = await evaluationFixture();

    t.after(f.cleanup);

    const id = await f.create();
    const keys = [evaluationKey(), evaluationKey()];
    const claims = await Promise.all(keys.map((key) => f.store.claim(id, key)));
    const first = claims.find((claim) => claim)!;
    const activeKey = keys[claims.findIndex((claim) => claim)];

    assert.equal(claims.filter(Boolean).length, 1);
    assert.equal(
      (await createIdentityStore(f.database.db).authenticate(activeKey!.digest))
        ?.teamId,
      f.team.id,
    );
    assert.equal(await f.store.finish(id, first.token), false);

    const one = (await f.store.nextCase(id, first.token))!;

    assert.equal(
      await f.store.record(id, first.token, one.caseIndex, success),
      true,
    );
    assert.equal(
      await f.store.record(id, first.token, one.caseIndex, success),
      false,
    );

    const interrupted = (await f.store.nextCase(id, first.token))!;

    await f.database.db.evaluationRun.update({
      where: { id },
      data: { leaseUntil: new Date(0), notifiedAt: null },
    });

    const second = (await f.store.claim(id, evaluationKey()))!;

    assert.equal(
      await createIdentityStore(f.database.db).authenticate(activeKey!.digest),
      undefined,
    );
    assert.equal(await f.store.heartbeat(id, first.token), false);
    assert.equal(
      await f.store.record(id, first.token, interrupted.caseIndex, success),
      false,
    );
    assert.equal(await f.store.heartbeat(id, second.token), true);

    const rows = (await f.store.results(f.team.id, id))!.items;

    assert.equal(rows[one.caseIndex]!.status, "succeeded");
    assert.equal(rows[interrupted.caseIndex]!.status, "uncertain");
    assert.equal(rows[interrupted.caseIndex]!.costNanorupees, null);

    for (;;) {
      const pending = await f.store.nextCase(id, second.token);

      if (!pending) break;

      assert.notEqual(pending.caseIndex, interrupted.caseIndex);
      assert.equal(
        await f.store.record(id, second.token, pending.caseIndex, success),
        true,
      );
    }

    assert.equal(await f.store.finish(id, second.token), true);
    assert.equal(
      (await f.store.get(f.team.id, id))!.status,
      "completed_with_errors",
    );
    assert.equal(await f.store.claim(id, evaluationKey()), undefined);
    assert.equal(
      await f.database.db.apiKey.count({
        where: {
          teamId: f.team.id,
          name: "Synthetic evaluation key",
          revokedAt: null,
        },
      }),
      1,
    );
    await assert.rejects(
      f.database.db
        .$executeRaw`UPDATE evaluation_case_results SET cost_nanorupees = 999 WHERE run_id = ${id}::uuid AND case_index = ${one.caseIndex}`,
    );
  },
);

verify(
  "revoked creators prevent execution and the matrix is bounded and paginated",
  async (t) => {
    const f = await evaluationFixture();

    t.after(f.cleanup);

    const id = await f.create({
      ...f.input(),
      promptVersions: [1, 2],
      targets: [
        { provider: "openai", model: "synthetic-openai" },
        { provider: "gemini", model: "synthetic-gemini" },
      ],
    });

    assert.equal((await f.store.get(f.team.id, id))!.totalCases, 96);
    assert.equal((await f.store.results(f.team.id, id))!.items.length, 50);
    assert.equal((await f.store.results(f.team.id, id))!.next, 49);
    assert.equal((await f.store.results(f.team.id, id, 49))!.items.length, 46);

    await f.database.db.apiKey.update({
      where: { id: f.team.keys[0]!.id },
      data: { revokedAt: new Date() },
    });

    assert.equal(await f.store.claim(id, evaluationKey()), undefined);
    assert.equal((await f.store.get(f.team.id, id))!.status, "failed");
    assert.equal(
      await f.database.db.apiKey.count({ where: { teamId: f.team.id } }),
      1,
    );
  },
);

verify(
  "run failure preserves completed work, marks in-flight cases uncertain and revokes access",
  async (t) => {
    const f = await evaluationFixture();

    t.after(f.cleanup);

    const id = await f.create();
    const key = evaluationKey();
    const claim = (await f.store.claim(id, key))!;
    const item = (await f.store.nextCase(id, claim.token))!;

    await f.store.fail(id, claim.token, "dataset_mismatch");

    const rows = (await f.store.results(f.team.id, id))!.items;

    assert.equal(rows[item.caseIndex]!.status, "uncertain");
    assert.equal(rows[item.caseIndex]!.costNanorupees, null);
    assert.equal(
      rows.find((row) => row.status === "failed")!.costNanorupees,
      "0",
    );
    assert.equal((await f.store.get(f.team.id, id))!.status, "failed");
    assert.equal(
      await createIdentityStore(f.database.db).authenticate(key.digest),
      undefined,
    );
    assert.equal(await f.store.claim(id, evaluationKey()), undefined);
  },
);

verify(
  "delegated keys share creator admission identity and immediately respect RPM, lease and revocation",
  async (t) => {
    const f = await evaluationFixture();

    t.after(f.cleanup);

    const id = await f.create();
    const key = evaluationKey();
    const creator = f.team.keys[0]!;
    const identity = createIdentityStore(f.database.db);
    const claim = (await f.store.claim(id, key))!;

    await f.database.db.apiKey.update({
      where: { id: creator.id },
      data: { rpm: 1 },
    });

    assert.deepEqual(await identity.authenticate(key.digest), {
      teamId: f.team.id,
      keyId: creator.id,
      rpm: 1,
    });
    assert.deepEqual(await identity.authenticate(creator.digest), {
      teamId: f.team.id,
      keyId: creator.id,
      rpm: 1,
    });

    await f.database.db.apiKey.update({
      where: { id: creator.id },
      data: { rpm: 0 },
    });

    assert.equal((await identity.authenticate(key.digest))?.rpm, 0);

    await f.database.db.apiKey.update({
      where: { id: creator.id },
      data: { rpm: null },
    });

    assert.equal((await identity.authenticate(key.digest))?.rpm, 30);

    await f.database.db.evaluationRun.update({
      where: { id },
      data: { leaseUntil: new Date(0) },
    });

    assert.equal(await identity.authenticate(key.digest), undefined);
    assert.ok(await identity.authenticate(creator.digest));

    await f.database.db.evaluationRun.update({
      where: { id },
      data: { leaseUntil: new Date(Date.now() + 120000) },
    });
    await f.database.db.apiKey.update({
      where: { id: creator.id },
      data: { revokedAt: new Date() },
    });

    assert.equal(await identity.authenticate(key.digest), undefined);
    assert.equal(await f.store.heartbeat(id, claim.token), false);
  },
);

verify(
  "reclaim cannot reset the durable processing deadline or extend delegated access",
  async (t) => {
    const f = await evaluationFixture();

    t.after(f.cleanup);

    const id = await f.create();
    const key = evaluationKey();

    assert.ok(await f.store.claim(id, key));

    await f.database.db.evaluationRun.update({
      where: { id },
      data: {
        startedAt: new Date(Date.now() - 1_800_001),
        leaseUntil: new Date(0),
        notifiedAt: null,
      },
    });

    assert.equal(
      await createIdentityStore(f.database.db).authenticate(key.digest),
      undefined,
    );
    assert.equal(await f.store.claim(id, evaluationKey()), undefined);
    assert.equal((await f.store.get(f.team.id, id))!.status, "failed");
    assert.ok(
      (await f.store.results(f.team.id, id))!.items.every(
        (item) => item.errorCode === "run_deadline",
      ),
    );
  },
);
