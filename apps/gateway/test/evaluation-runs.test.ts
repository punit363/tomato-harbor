import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { EvaluationApiStore } from "@tomato/database";
import { chatFixture, fakeProvider } from "./chat.fixtures.js";

const body = () => ({
  idempotencyKey: randomUUID(),
  datasetId: "refund-resolution",
  datasetVersion: 1,
  promptName: "refund",
  promptVersions: [1],
  targets: [{ provider: "openai", model: "openai-model" }],
});
const adminKey = "test-evaluation-administrator-key-0001";

const fixture = (create?: EvaluationApiStore["create"]) => {
  const seen: string[] = [];
  const id = randomUUID();
  const store: EvaluationApiStore = {
    create:
      create ??
      (async (teamId) => {
        seen.push(teamId);
        return { id, created: true };
      }),
    get: async (teamId) => {
      seen.push(teamId);
      return undefined;
    },
    results: async (teamId) => {
      seen.push(teamId);
      return undefined;
    },
    report: async (teamId) => {
      seen.push(teamId);
      return undefined;
    },
    list: async (teamId) => {
      seen.push(teamId);
      return { items: [], next: null };
    },
  };
  const f = chatFixture(
    [fakeProvider()],
    false,
    undefined,
    undefined,
    60,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    store,
    adminKey,
  );

  return { ...f, seen, id, evaluationStore: store };
};

test("authenticated run creation returns 202 and reads always receive identity tenant scope", async (t) => {
  const f = fixture();

  t.after(() => f.client.close());

  const created = await f.client.request({
    url: "/v1/evaluations",
    method: "POST",
    headers: f.headers,
    payload: body(),
  });

  assert.equal(created.statusCode, 202);
  assert.equal(created.headers.location, `/v1/evaluations/${f.id}`);
  assert.equal(created.json().runId, f.id);
  assert.equal(created.headers["cache-control"], "no-store");
  assert.equal(
    (
      await f.client.request({
        url: `/v1/evaluations/${f.id}`,
        headers: f.headers,
      })
    ).statusCode,
    404,
  );
  assert.equal(
    (
      await f.client.request({
        url: `/v1/evaluations/${f.id}/results`,
        headers: f.headers,
      })
    ).statusCode,
    404,
  );
  assert.equal(
    (await f.client.request({ url: "/v1/evaluations", headers: f.headers }))
      .statusCode,
    200,
  );
  assert.equal(new Set(f.seen).size, 1);
  assert.ok(
    f.seen.every((team) => team === "2adf1ca1-a123-4234-9123-12abcdef5678"),
  );

  const catalog = await f.client.request({
    url: "/v1/evaluation-datasets",
    headers: f.headers,
  });

  assert.equal(catalog.json().items[0].caseCount, 24);
  assert.equal(
    (
      await f.client.request({
        url: "/v1/evaluation-datasets/refund-resolution/1",
        headers: f.headers,
      })
    ).json().cases.length,
    24,
  );
});

test("run inputs, configured models, authorization, conflicts and sanitized storage failures are enforced", async (t) => {
  let called = 0;
  const f = fixture(async () => {
    called += 1;
    return "limited";
  });

  t.after(() => f.client.close());

  assert.equal(
    (
      await f.client.request({
        url: "/v1/evaluations",
        method: "POST",
        payload: body(),
      })
    ).statusCode,
    401,
  );

  for (const input of [
    { ...body(), targets: [{ provider: "openai", model: "auto" }] },
    { ...body(), promptVersions: [1, 1] },
    { ...body(), maxOutputTokens: 100000 },
    { ...body(), teamId: randomUUID() },
  ]) {
    assert.equal(
      (
        await f.client.request({
          url: "/v1/evaluations",
          method: "POST",
          headers: f.headers,
          payload: input,
        })
      ).statusCode,
      400,
    );
  }

  assert.equal(called, 0);

  const limited = await f.client.request({
    url: "/v1/evaluations",
    method: "POST",
    headers: f.headers,
    payload: body(),
  });

  assert.equal(limited.statusCode, 429);
  assert.equal(limited.headers["retry-after"], "30");
  assert.equal(
    (
      await f.client.request({
        url: `/v1/evaluations/${f.id}/results?after=-1`,
        headers: f.headers,
      })
    ).statusCode,
    400,
  );

  const broken = fixture(async () => {
    throw new Error("private database credential");
  });

  t.after(() => broken.client.close());

  const failure = await broken.client.request({
    url: "/v1/evaluations",
    method: "POST",
    headers: broken.headers,
    payload: body(),
  });

  assert.equal(failure.statusCode, 503);
  assert.equal(failure.body.includes("private"), false);
});

test("evaluation reports enforce authentication, tenant scope and sanitized errors", async (t) => {
  const f = fixture();

  t.after(() => f.client.close());

  assert.equal(
    (await f.client.request({ url: `/v1/evaluations/${f.id}/report` }))
      .statusCode,
    401,
  );
  assert.equal(
    (
      await f.client.request({
        url: `/v1/evaluations/${f.id}/report`,
        headers: f.headers,
      })
    ).statusCode,
    404,
  );
  assert.equal(
    (
      await f.client.request({
        url: `/v1/evaluations/${f.id}/report?after=1`,
        headers: f.headers,
      })
    ).statusCode,
    400,
  );
  assert.equal(new Set(f.seen).size, 1);
});

test("report failures remain sanitized and do not reflect scoring data", async (t) => {
  const f = fixture();

  t.after(() => f.client.close());

  f.evaluationStore.report = async () => {
    throw new Error("private scoring record");
  };

  const response = await f.client.request({
    url: `/v1/evaluations/${f.id}/report`,
    headers: f.headers,
  });

  assert.equal(response.statusCode, 503);
  assert.equal(response.body.includes("private"), false);
  assert.equal(response.headers["cache-control"], "no-store");
});

test("admin comparison routes take tenant scope from the path and accept only reads", async (t) => {
  const f = fixture();

  t.after(() => f.client.close());

  const teamId = randomUUID();
  const base = `/api/admin/teams/${teamId}/evaluations`;
  const headers = { authorization: `Bearer ${adminKey}` };
  const unauthorized = await f.client.request({
    url: base,
    headers: f.headers,
  });

  assert.equal(unauthorized.statusCode, 401);
  assert.equal(
    (await f.client.request({ url: base, headers })).statusCode,
    200,
  );
  assert.equal(
    (await f.client.request({ url: `${base}/${f.id}/report`, headers }))
      .statusCode,
    404,
  );
  assert.equal(
    (
      await f.client.request({
        url: base,
        method: "POST",
        headers,
        payload: body(),
      })
    ).statusCode,
    404,
  );
  assert.deepEqual(f.seen, [teamId, teamId]);
});
