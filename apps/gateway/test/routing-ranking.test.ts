import assert from "node:assert/strict";
import { test } from "node:test";
import { rankProviders } from "../src/routing/rank-providers.js";
import { RoutingError } from "../src/routing/routing-error.js";
import { createPricingCatalog } from "../src/pricing/pricing-catalog.js";
import { policy, fakeRoutingStore } from "./routing.fixtures.js";
import { fakeProvider, chatInput } from "./chat.fixtures.js";
import { syntheticBudgetConfig } from "./live-budget.fixtures.js";

const fixture = () => {
  const providers = [
    fakeProvider(),
    fakeProvider({ name: "gemini", model: "gemini-model" }),
  ];
  const synthetic = syntheticBudgetConfig(providers);
  const { store } = fakeRoutingStore();

  return { providers, synthetic, store };
};

test("cheapest quotes verified input ceilings and explicit output caps; ties preserve candidate priority", async () => {
  const f = fixture();
  const catalog = createPricingCatalog(f.synthetic.pricing);

  f.synthetic.limits[0]!.maxInputTokens = 10000;

  const ranked = await rankProviders(
    policy("cheapest"),
    f.providers,
    { messages: chatInput.messages, max_completion_tokens: 2 },
    "auto",
    f.store,
    catalog,
    f.synthetic.limits,
  );

  assert.equal(ranked.providers[0]?.name, "gemini");
  assert.equal(ranked.basis, "price_quote");

  f.synthetic.limits[0]!.maxInputTokens = 100;

  const tied = await rankProviders(
    policy("cheapest"),
    f.providers,
    { messages: chatInput.messages },
    "auto",
    f.store,
    catalog,
    f.synthetic.limits,
  );

  assert.equal(tied.providers[0]?.name, "openai");
});

test("candidates without billing capability are excluded, but an explicit incapable model is rejected", async () => {
  const f = fixture();
  const catalog = createPricingCatalog(f.synthetic.pricing);

  f.synthetic.limits[0]!.maxOutputTokens = 1;

  const ranked = await rankProviders(
    policy(),
    f.providers,
    { messages: chatInput.messages, max_completion_tokens: 2 },
    "auto",
    f.store,
    catalog,
    f.synthetic.limits,
  );

  assert.deepEqual(
    ranked.providers.map((provider) => provider.name),
    ["gemini"],
  );
  await assert.rejects(
    rankProviders(
      policy(),
      f.providers,
      { messages: chatInput.messages, max_completion_tokens: 2 },
      "openai-model",
      f.store,
      catalog,
      f.synthetic.limits,
    ),
  );
  await assert.rejects(
    rankProviders(
      policy(),
      [],
      { messages: [] },
      "auto",
      f.store,
      catalog,
      f.synthetic.limits,
    ),
    (error) =>
      error instanceof RoutingError && error.code === "routing_unavailable",
  );
});

test("identical model names at two providers select the permitted policy candidate", async () => {
  const f = fixture();

  f.providers[1] = fakeProvider({ name: "gemini", model: "openai-model" });

  const synthetic = syntheticBudgetConfig(f.providers);
  const selected = {
    ...policy(),
    candidates: [{ provider: "gemini" as const, model: "openai-model" }],
  };
  const ranked = await rankProviders(
    selected,
    f.providers,
    { messages: chatInput.messages },
    "openai-model",
    f.store,
    createPricingCatalog(synthetic.pricing),
    synthetic.limits,
  );

  assert.equal(ranked.providers[0]?.name, "gemini");
  assert.equal(ranked.basis, "explicit_model");
});

test("insufficient or invalid latency samples cannot be represented as a measured fastest decision", async () => {
  const f = fixture();
  const catalog = createPricingCatalog(f.synthetic.pricing);

  for (const samples of [2, 3]) {
    f.store.latencies = async (targets) =>
      targets.map((target) => ({
        ...target,
        samples,
        p50Ms: target.provider === "gemini" ? NaN : 100,
      }));

    const result = await rankProviders(
      policy("fastest"),
      f.providers,
      { messages: chatInput.messages },
      "auto",
      f.store,
      catalog,
      f.synthetic.limits,
    );

    assert.equal(result.providers[0]?.name, "openai");
    assert.equal(result.basis, "insufficient_observations");
  }
});
