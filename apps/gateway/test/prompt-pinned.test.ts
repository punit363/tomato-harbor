import assert from "node:assert/strict";
import { test } from "node:test";
import { promptFixture } from "./prompt-fixture.js";

test("explicit version rendering is pinned and invalid/missing versions fail safely", async (t) => {
  const f = promptFixture();

  t.after(() => f.client.close());

  await f.author("Version one: {{issue}}");

  assert.equal((await f.version("Version two: {{issue}}")).statusCode, 201);
  assert.equal((await f.version("Stale {{issue}}")).statusCode, 409);

  const one = await f.render({ issue: "Missing item" }, { version: 1 });
  const two = await f.render({ issue: "Missing item" }, { version: 2 });

  assert.equal(one.json().rendered, "Version one: Missing item");
  assert.equal(two.json().rendered, "Version two: Missing item");
  assert.equal(two.json().version, 2);
  assert.equal(
    (await f.render({ issue: "x" }, { version: 3 })).statusCode,
    404,
  );
  assert.equal(
    (await f.render({ issue: "x" }, { version: 0 })).statusCode,
    400,
  );
  assert.equal((await f.render({ issue: "x" })).json().version, 1);
});

test("version inspection is admin-only and accepts only canonical positive cursors", async (t) => {
  const f = promptFixture();

  t.after(() => f.client.close());

  await f.author("Version one: {{issue}}");
  await f.version("Version two: {{issue}}");

  const url = `/api/admin/teams/${f.teamId}/prompts/refund/versions`;
  const headers = { authorization: `Bearer ${f.admin}` };
  const list = await f.client.request({ url: `${url}?after=1`, headers });

  assert.deepEqual(
    list.json().items.map((row: { version: number }) => row.version),
    [2],
  );
  assert.equal(
    (await f.client.request({ url: `${url}/2`, headers })).json().version,
    2,
  );
  assert.equal(
    (await f.client.request({ url: `${url}/1%0A`, headers })).statusCode,
    400,
  );
  assert.equal(
    (
      await f.client.request({
        url,
        headers: { authorization: `Bearer ${f.key.apiKey}` },
      })
    ).statusCode,
    401,
  );
});
