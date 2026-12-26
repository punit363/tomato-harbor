import assert from "node:assert/strict";
import { test } from "node:test";
import { promptFixture } from "./prompt-fixture.js";

test("promotion and rollback are live, revision-checked and leave pinned versions unchanged", async (t) => {
  const f = promptFixture();

  t.after(() => f.client.close());

  await f.author("Version one: {{issue}}");
  await f.version("Version two: {{issue}}");

  const before = await f.render({ issue: "Missing" });

  assert.equal(before.json().version, 1);
  assert.equal(before.json().productionRevision, 1);
  assert.equal((await f.promote(2, 1)).json().revision, 2);
  assert.equal((await f.promote(1, 1)).statusCode, 409);

  const promoted = await f.render({ issue: "Missing" });

  assert.equal(promoted.json().rendered, "Version two: Missing");
  assert.equal(promoted.json().productionRevision, 2);
  assert.equal(
    (await f.render({ issue: "Missing" }, { version: 1 })).json().rendered,
    "Version one: Missing",
  );
  assert.equal((await f.promote(1, 2)).json().revision, 3);
  assert.equal(
    (await f.render({ issue: "Missing" })).json().rendered,
    "Version one: Missing",
  );
  assert.equal((await f.promote(1, 3)).json().revision, 3);

  const url = `/api/admin/teams/${f.teamId}/prompts/refund`;
  const headers = { authorization: `Bearer ${f.admin}` };
  const history = await f.client.request({
    url: `${url}/promotions?after=1`,
    headers,
  });

  assert.deepEqual(
    history
      .json()
      .items.map((row: { revision: number; version: number }) => [
        row.revision,
        row.version,
      ]),
    [
      [2, 2],
      [3, 1],
    ],
  );
  assert.equal(
    (await f.client.request({ url: `${url}/production`, headers })).json()
      .revision,
    3,
  );
});

test("production changes enforce admin scope, validate inputs and fail closed", async (t) => {
  const f = promptFixture();

  t.after(() => f.client.close());

  await f.author("Version one: {{issue}}");

  assert.equal((await f.promote(2, 1)).statusCode, 404);
  assert.equal((await f.promote(1, 1, f.otherId)).statusCode, 404);
  assert.equal((await f.promote(1, 0)).statusCode, 400);
  assert.equal((await f.promote(1, 2147483647)).statusCode, 400);
  assert.equal(
    (
      await f.client.request({
        url: `/api/admin/teams/${f.teamId}/prompts/refund/production`,
        method: "PUT",
        headers: { authorization: `Bearer ${f.key.apiKey}` },
        payload: { version: 1, expectedRevision: 1 },
      })
    ).statusCode,
    401,
  );

  f.prompts.getProduction = async () => {
    throw new Error("private storage diagnostics");
  };

  const failed = await f.render({ issue: "sensitive input" });

  assert.equal(failed.statusCode, 503);
  assert.equal(failed.body.includes("private"), false);
  assert.equal(failed.body.includes("sensitive"), false);
});
