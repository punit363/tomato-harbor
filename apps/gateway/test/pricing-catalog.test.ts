import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPricingCatalog,
  parsePricingConfig,
} from "../src/pricing/pricing-catalog.js";
import { readConfig } from "../src/config.js";
import { pricingInput } from "./pricing.fixtures.js";

const invalidConfig = (input: unknown) => {
  assert.throws(() => parsePricingConfig(JSON.stringify(input)), {
    message: "Invalid pricing configuration",
  });
};

test("canonical model order, decimals, field order and timezone yield one version", () => {
  const input = pricingInput();
  const a = createPricingCatalog(input);

  input.models.reverse();
  input.models[0]!.inputUsdPerMillion = "2.000000000";
  input.fx.usdToInr = "80.000";
  input.fx.asOf = "2026-12-25T05:30:00+05:30";

  const b = createPricingCatalog({
    models: input.models,
    fx: input.fx,
    label: input.label,
  });

  assert.equal(a.version, b.version);
  assert.match(a.version, /^pricing-v1-[a-f0-9]{64}$/);
  assert.equal(a.fx.usdToInr, "80.000000000");
});

for (const field of ["label", "fx", "rate", "source", "model"]) {
  test(`${field} changes produce a new pricing version`, () => {
    const input = pricingInput();
    const before = createPricingCatalog(input);

    if (field === "label") input.label = "revision-two";
    if (field === "fx") input.fx.usdToInr = "81";
    if (field === "rate") input.models[0]!.outputUsdPerMillion = "3";
    if (field === "source")
      input.fx.sourceUrl = "https://example.com/another-source";
    if (field === "model") input.models[0]!.model = "another-model";

    assert.notEqual(before.version, createPricingCatalog(input).version);
  });
}

test("snapshots are detached from caller input and deeply frozen", () => {
  const input = pricingInput();
  const catalog = createPricingCatalog(input);

  input.fx.usdToInr = "999";
  input.models[0]!.model = "mutated";

  assert.equal(catalog.fx.usdToInr, "80.000000000");
  assert.ok(catalog.models.some((price) => price.model === "test-model"));
  assert.ok(Object.isFrozen(catalog));
  assert.ok(Object.isFrozen(catalog.fx));
  assert.ok(Object.isFrozen(catalog.models));
  assert.ok(catalog.models.every(Object.isFrozen));
});

for (const bad of [
  "-1",
  "NaN",
  "Infinity",
  "1e-3",
  "0.0000000001",
  "01",
  "1.",
  ".5",
  " 1",
  "1000000000",
  1,
  null,
]) {
  test(`invalid money ${String(bad)} is rejected without echo`, () => {
    const input = pricingInput();
    const invalid = {
      ...input,
      models: [{ ...input.models[0], inputUsdPerMillion: bad }],
    };

    invalidConfig(invalid);
  });
}

test("reject duplicate models, invalid sources, unknown fields, dates, FX and cached rate", () => {
  const input = pricingInput();

  invalidConfig({ ...input, models: [input.models[0], input.models[0]] });
  invalidConfig({ ...input, unexpected: "secret" });
  invalidConfig({ ...input, models: [] });
  invalidConfig({
    ...input,
    models: [{ ...input.models[0], cachedInputUsdPerMillion: "2" }],
  });

  for (const sourceUrl of [
    "invalid-private",
    "http://example.com",
    "https://user:private@example.com",
  ]) {
    invalidConfig({ ...input, fx: { ...input.fx, sourceUrl } });
  }

  for (const usdToInr of ["0", "-1", "NaN"]) {
    invalidConfig({ ...input, fx: { ...input.fx, usdToInr } });
  }

  invalidConfig({ ...input, fx: { ...input.fx, asOf: "not-a-date" } });
});

test("JSON parsing, size and startup validation never echo pricing contents", () => {
  for (const raw of [
    "{private-secret",
    "x".repeat(262145),
    "null",
    '{"private-secret":true}',
  ]) {
    assert.throws(() => readConfig({ PRICING_CONFIG_JSON: raw }), {
      message: "Invalid gateway configuration fields: PRICING_CONFIG_JSON",
    });
  }

  assert.equal(readConfig({}).PRICING_CONFIG_JSON, undefined);
  assert.equal(
    readConfig({ PRICING_CONFIG_JSON: " " }).PRICING_CONFIG_JSON,
    undefined,
  );
  assert.ok(
    readConfig({ PRICING_CONFIG_JSON: JSON.stringify(pricingInput()) })
      .PRICING_CONFIG_JSON?.version,
  );
});
