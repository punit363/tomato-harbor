import assert from "node:assert/strict";
import { test } from "node:test";
import {
  budgetsFixture,
  fakeBudgetStore,
  budgetView,
} from "./budgets.fixtures.js";

for (const method of ["GET", "PUT"]) {
  test(`budget ${method} requires administrator authentication`, async (t) => {
    const f = budgetsFixture(fakeBudgetStore());

    t.after(() => f.client.close());

    for (const authorization of [undefined, `Bearer tm_${"x".repeat(43)}`]) {
      const response = await f.client.request({
        method,
        url: f.url,
        headers: authorization ? { authorization } : {},
        payload:
          method === "PUT"
            ? { token_limit: "100", budget_inr: "50" }
            : undefined,
      });

      assert.equal(response.statusCode, 401);
    }
  });
}

test("budget status serializes money and integer counters without precision loss", async (t) => {
  const f = budgetsFixture(fakeBudgetStore());

  t.after(() => f.client.close());

  const response = await f.client.request({ url: f.url, headers: f.headers });

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(response.json().available, {
    tokens: "700",
    inr: "4997.000000000",
  });
  assert.equal(response.json().period_start, "2026-12-01");
  assert.equal(response.json().inference_enforced, false);
});

test("budget configuration uses exact nanorupees and preserves zero/null", async (t) => {
  let calls = 0;
  const f = budgetsFixture(
    fakeBudgetStore({
      configure: async (_team, limits) => {
        calls += 1;
        assert.deepEqual(
          limits,
          calls === 1
            ? { tokens: 0n, nanorupees: 123456789012n }
            : { tokens: null, nanorupees: null },
        );
        return { ...budgetView(), limits };
      },
    }),
  );

  t.after(() => f.client.close());

  for (const payload of [
    { token_limit: "0", budget_inr: "123.456789012" },
    { token_limit: null, budget_inr: null },
  ]) {
    assert.equal(
      (
        await f.client.request({
          method: "PUT",
          url: f.url,
          headers: f.headers,
          payload,
        })
      ).statusCode,
      200,
    );
  }

  assert.equal(calls, 2);
});

for (const payload of [
  {},
  { token_limit: "-1", budget_inr: null },
  { token_limit: 10, budget_inr: "2" },
  { token_limit: "9223372036854775808", budget_inr: null },
  { token_limit: null, budget_inr: "9223372036.854775808" },
  { token_limit: null, budget_inr: "1e3" },
  { token_limit: null, budget_inr: "1.0000000001" },
  { token_limit: "1", budget_inr: "2", unexpected: "private" },
]) {
  test(`invalid budget input ${JSON.stringify(payload)} never reaches storage`, async (t) => {
    const f = budgetsFixture(
      fakeBudgetStore({
        configure: async () => assert.fail("Invalid input reached storage"),
      }),
    );

    t.after(() => f.client.close());

    const response = await f.client.request({
      method: "PUT",
      url: f.url,
      headers: f.headers,
      payload,
    });

    assert.equal(response.statusCode, 400);
    assert.equal(response.json().error.code, "invalid_budget");
    assert.doesNotMatch(response.body, /private/);
  });
}

test("missing teams and missing/unavailable stores have explicit sanitized errors", async (t) => {
  for (const [store, status] of [
    [undefined, 503],
    [fakeBudgetStore({ get: async () => undefined }), 404],
    [
      fakeBudgetStore({
        get: async () => {
          throw new Error("postgres://private:secret@host");
        },
      }),
      503,
    ],
  ] as const) {
    const f = budgetsFixture(store);

    t.after(() => f.client.close());

    const response = await f.client.request({ url: f.url, headers: f.headers });

    assert.equal(response.statusCode, status);
    assert.doesNotMatch(response.body, /private|secret|postgres/);
  }
});
