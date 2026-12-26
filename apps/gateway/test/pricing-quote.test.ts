import assert from "node:assert/strict";
import { test } from "node:test";
import { createPricingCatalog } from "../src/pricing/pricing-catalog.js";
import { PricingError, quoteTokens } from "../src/pricing/quote.service.js";
import { pricingInput, quoteInput } from "./pricing.fixtures.js";

const catalog = createPricingCatalog(pricingInput());

test("quote charges cached input once and retains exact pricing assumptions", () => {
  const result = quoteTokens(catalog, quoteInput);

  assert.equal(result.totalNanorupees, "88000000");
  assert.equal(result.totalInr, "0.088000000");
  assert.equal(result.usage.totalTokens, 1100);
  assert.equal(result.pricingVersion, catalog.version);
  assert.equal(result.pricing.fx.usdToInr, "80.000000000");
  assert.equal(result.pricing.model.provider, "openai");
  assert.equal(result.rounding, "ceil_total_to_nanorupee");
});

test("same model name at a different provider uses distinct rates", () => {
  const result = quoteTokens(catalog, { ...quoteInput, provider: "gemini" });

  assert.equal(result.totalInr, "0.168000000");
});

test("one tiny aggregate charge rounds upward once, not per token category", () => {
  const input = pricingInput();

  input.fx.usdToInr = "1";
  input.models[0]!.inputUsdPerMillion = "0.000000001";
  input.models[0]!.cachedInputUsdPerMillion = "0.000000001";
  input.models[0]!.outputUsdPerMillion = "0.000000001";

  const result = quoteTokens(createPricingCatalog(input), {
    ...quoteInput,
    inputTokens: 2,
    cachedInputTokens: 1,
    outputTokens: 1,
  });

  assert.equal(result.totalNanorupees, "1");
  assert.equal(result.totalInr, "0.000000001");
});

test("zero usage and explicitly zero rates produce exactly zero", () => {
  assert.equal(
    quoteTokens(catalog, {
      ...quoteInput,
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
    }).totalNanorupees,
    "0",
  );

  const input = pricingInput();

  input.models[0]!.inputUsdPerMillion = "0";
  input.models[0]!.cachedInputUsdPerMillion = "0";
  input.models[0]!.outputUsdPerMillion = "0";

  assert.equal(
    quoteTokens(createPricingCatalog(input), quoteInput).totalNanorupees,
    "0",
  );
});

test("large safe token counts preserve precision beyond Number monetary capacity", () => {
  const input = pricingInput();

  input.fx.usdToInr = "999999999.999999999";
  input.models[0]!.inputUsdPerMillion = "999999999.999999999";

  const result = quoteTokens(createPricingCatalog(input), {
    ...quoteInput,
    inputTokens: Number.MAX_SAFE_INTEGER,
    cachedInputTokens: 0,
    outputTokens: 0,
  });
  const expected =
    (BigInt(Number.MAX_SAFE_INTEGER) * 999999999999999999n ** 2n +
      999999999999999n) /
    1000000000000000n;

  assert.equal(result.totalNanorupees, String(expected));
  assert.ok(BigInt(result.totalNanorupees) > BigInt(Number.MAX_SAFE_INTEGER));
  assert.doesNotThrow(() => JSON.stringify(result));
});

for (const counts of [
  { inputTokens: -1 },
  { outputTokens: 0.5 },
  { cachedInputTokens: 1001 },
  { inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 1 },
  { inputTokens: Infinity },
  { cachedInputTokens: NaN },
]) {
  test(`invalid usage ${JSON.stringify(counts)} is rejected`, () => {
    assert.throws(
      () => quoteTokens(catalog, { ...quoteInput, ...counts }),
      (error: unknown) =>
        error instanceof PricingError && error.code === "invalid_pricing_quote",
    );
  });
}

test("unknown models and version drift never silently quote zero", () => {
  assert.throws(
    () => quoteTokens(catalog, { ...quoteInput, model: "auto" }),
    (error: unknown) =>
      error instanceof PricingError && error.code === "pricing_unknown_model",
  );
  assert.throws(
    () =>
      quoteTokens(catalog, {
        ...quoteInput,
        expectedPricingVersion: `pricing-v1-${"0".repeat(64)}`,
      }),
    (error: unknown) =>
      error instanceof PricingError &&
      error.code === "pricing_version_mismatch",
  );

  assert.equal(
    quoteTokens(catalog, {
      ...quoteInput,
      expectedPricingVersion: catalog.version,
    }).totalNanorupees,
    "88000000",
  );
});
