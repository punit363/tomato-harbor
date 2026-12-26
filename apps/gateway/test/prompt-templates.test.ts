import assert from "node:assert/strict";
import { test } from "node:test";
import { promptFixture } from "./prompt-fixture.js";

test("admin authoring and authenticated rendering preserve tenant scope and literal inserted values", async (t) => {
  const f = promptFixture();

  t.after(() => f.client.close());

  assert.equal(
    (await f.author("Foreign {{issue}}", f.otherId)).statusCode,
    201,
  );
  assert.equal((await f.render({ issue: "hello" })).statusCode, 404);
  assert.equal(
    (await f.author("Issue: {{issue}}; order: {{status}}")).statusCode,
    201,
  );

  const response = await f.render({ issue: "{{status}}", status: "Delivered" });

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().rendered, "Issue: {{status}}; order: Delivered");
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal((await f.render({ issue: "Missing" })).statusCode, 400);
  assert.equal(
    (
      await f.render(
        { issue: "Missing", status: "Delivered" },
        { teamId: f.otherId },
      )
    ).statusCode,
    400,
  );
  assert.equal((await f.author("Replace {{issue}}")).statusCode, 409);
});

test("unauthorized authoring, malformed syntax and extra variables fail without reflecting content", async (t) => {
  const f = promptFixture();

  t.after(() => f.client.close());

  const denied = await f.client.request({
    url: `/api/admin/teams/${f.teamId}/prompts`,
    method: "POST",
    headers: { authorization: `Bearer ${f.key.apiKey}` },
    payload: { name: "refund", template: "Secret {{issue}}" },
  });

  assert.equal(denied.statusCode, 401);
  assert.equal((await f.author("Private {{customer.name}}")).statusCode, 400);

  await f.author("Issue: {{issue}}");

  const bad = await f.render({ issue: "private", extra: "sensitive" });

  assert.equal(bad.statusCode, 400);
  assert.equal(bad.body.includes("sensitive"), false);
});
