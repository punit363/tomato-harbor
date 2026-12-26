import assert from "node:assert/strict";
import { test } from "node:test";
import {
  pricingFixture,
  pricingInput,
  quoteInput,
} from "./pricing.fixtures.js";

for (const url of ["/api/admin/pricing", "/api/admin/pricing/quote"]) {
  test(`${url} rejects unauthenticated and team-shaped credentials`, async (t) => {
    const f = pricingFixture();

    t.after(() => f.client.close());

    const method = url.endsWith("quote") ? "POST" : "GET";

    for (const authorization of [undefined, `Bearer tm_${"x".repeat(43)}`]) {
      const result = await f.client.request({
        url,
        method,
        headers: authorization ? { authorization } : {},
        payload: method === "POST" ? quoteInput : undefined,
      });

      assert.equal(result.statusCode, 401);
      assert.equal(result.json().error.code, "invalid_api_key");
    }
  });
}

test("admin reads a versioned snapshot and obtains a serializable exact quote", async (t) => {
  const f = pricingFixture();

  t.after(() => f.client.close());

  const snapshot = await f.client.request({
    url: "/api/admin/pricing",
    headers: f.headers,
  });
  const quote = await f.client.request({
    url: "/api/admin/pricing/quote",
    method: "POST",
    headers: f.headers,
    payload: { ...quoteInput, expectedPricingVersion: snapshot.json().version },
  });

  assert.equal(snapshot.statusCode, 200);
  assert.equal(snapshot.headers["cache-control"], "no-store");
  assert.equal(quote.statusCode, 200);
  assert.equal(quote.json().totalNanorupees, "88000000");
  assert.equal(quote.json().pricingVersion, snapshot.json().version);
  assert.deepEqual(quote.json().pricing.fx, snapshot.json().fx);
});

test("no pricing is explicit 503 rather than assumed free", async (t) => {
  const f = pricingFixture(null);

  t.after(() => f.client.close());

  for (const method of ["GET", "POST"]) {
    const response = await f.client.request({
      method,
      url: `/api/admin/pricing${method === "POST" ? "/quote" : ""}`,
      headers: f.headers,
      payload: method === "POST" ? quoteInput : undefined,
    });

    assert.equal(response.statusCode, 503);
    assert.equal(response.json().error.code, "pricing_not_configured");
  }
});

test("admin quote reports unknown model, invalid usage and version conflicts without echoing input", async (t) => {
  const f = pricingFixture();

  t.after(() => f.client.close());

  for (const [payload, status, code] of [
    [
      { ...quoteInput, model: "private-unknown-model" },
      400,
      "pricing_unknown_model",
    ],
    [{ ...quoteInput, inputTokens: -1 }, 400, "invalid_pricing_quote"],
    [{ ...quoteInput, unexpected: "private" }, 400, "invalid_pricing_quote"],
    [
      { ...quoteInput, expectedPricingVersion: `pricing-v1-${"0".repeat(64)}` },
      409,
      "pricing_version_mismatch",
    ],
  ] as const) {
    const result = await f.client.request({
      method: "POST",
      url: "/api/admin/pricing/quote",
      headers: f.headers,
      payload,
    });

    assert.equal(result.statusCode, status);
    assert.equal(result.json().error.code, code);
    assert.doesNotMatch(result.body, /private|stack/);
  }
});

test("omitted cached tokens default to zero", async (t) => {
  const f = pricingFixture(pricingInput());

  t.after(() => f.client.close());

  const result = await f.client.request({
    method: "POST",
    url: "/api/admin/pricing/quote",
    headers: f.headers,
    payload: {
      provider: "openai",
      model: "test-model",
      inputTokens: 1000,
      outputTokens: 100,
    },
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.json().usage.cachedInputTokens, 0);
  assert.equal(result.json().totalInr, "0.096000000");
});
