import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  configuration,
  fakeRoutingStore,
  policy,
  routingAdmin,
  routingFixture,
} from "./routing.fixtures.js";
import { ProviderError } from "../src/providers/provider-error.js";
import { fakeProvider } from "./chat.fixtures.js";
import { hash } from "./response-attribution.fixtures.js";

for (const stream of [false, true]) {
  test(`team defaults and named overrides drive isolated stream=${stream} routing and traces`, async (t) => {
    const f = routingFixture();
    const a = configuration("cheapest");
    const b = configuration("priority");

    a.routes.push({
      name: "important",
      policy: {
        ...policy("priority"),
        candidates: [...policy().candidates].reverse(),
      },
    });
    t.after(() => f.client.close());

    assert.equal(
      (await f.admin(f.teamA, "PUT", { expectedRevision: 0, config: a }))
        .statusCode,
      200,
    );
    assert.equal(
      (await f.admin(f.teamB, "PUT", { expectedRevision: 0, config: b }))
        .statusCode,
      200,
    );

    const [responseA, responseB, override] = await Promise.all([
      f.chat(f.teamA, "unknown-model", undefined, stream),
      f.chat(f.teamB, "auto", undefined, stream),
      f.chat(f.teamA, "auto", "important", stream),
    ]);

    assert.equal(responseA.headers["x-tomato-provider"], "gemini");
    assert.equal(responseA.headers["x-tomato-routing-basis"], "price_quote");
    assert.equal(responseA.headers["x-tomato-routing-strategy"], "cheapest");
    assert.equal(responseB.headers["x-tomato-provider"], "openai");
    assert.equal(override.headers["x-tomato-provider"], "gemini");
    assert.equal(override.headers["x-tomato-routing-strategy"], "priority");
    assert.equal(override.headers["x-tomato-routing-revision"], "1");

    const terminal = f.events.find(
      (event) =>
        event.kind === "request" &&
        event.requestId === override.headers["x-request-id"],
    )!;

    assert.equal(terminal.teamId, f.teamA);
    assert.equal(terminal.routingStrategy, "priority");
    assert.equal(terminal.routingRevision, 1);
    assert.equal(terminal.routeHash, hash("important"));
    assert.equal(terminal.preferredProvider, "gemini");
    assert.equal(terminal.fallback, false);
    assert.doesNotMatch(JSON.stringify(f.events), /important|unknown-model/);
  });
}

test("quality uses explicit pinned scores and allowed explicit models override policy ranking", async (t) => {
  const f = routingFixture();

  t.after(() => f.client.close());
  await f.admin(f.teamA, "PUT", {
    expectedRevision: 0,
    config: configuration("quality"),
  });

  const quality = await f.chat(f.teamA);
  const explicit = await f.chat(f.teamA, "openai-model");

  assert.equal(quality.headers["x-tomato-provider"], "gemini");
  assert.equal(quality.headers["x-tomato-routing-basis"], "operator_quality");
  assert.equal(explicit.headers["x-tomato-provider"], "openai");
  assert.equal(explicit.headers["x-tomato-routing-basis"], "explicit_model");
});

test("fastest uses sufficient observations and safely falls back to configured priority", async (t) => {
  const f = routingFixture();

  t.after(() => f.client.close());
  await f.admin(f.teamA, "PUT", {
    expectedRevision: 0,
    config: configuration("fastest"),
  });

  const cold = await f.chat(f.teamA);

  assert.equal(cold.headers["x-tomato-provider"], "openai");
  assert.equal(
    cold.headers["x-tomato-routing-basis"],
    "insufficient_observations",
  );

  f.store.latencies = async (targets) =>
    targets.map((target) => ({
      ...target,
      samples: 3,
      p50Ms: target.provider === "gemini" ? 20 : 100,
    }));

  const warm = await f.chat(f.teamA);

  assert.equal(warm.headers["x-tomato-provider"], "gemini");
  assert.equal(warm.headers["x-tomato-routing-basis"], "observed_latency");

  f.store.latencies = async () => {
    throw new Error("private telemetry error");
  };

  const degraded = await f.chat(f.teamA);

  assert.equal(degraded.statusCode, 200);
  assert.equal(degraded.headers["x-tomato-provider"], "openai");
  assert.equal(
    degraded.headers["x-tomato-routing-basis"],
    "insufficient_observations",
  );
});

test("policy fallback stays within allowed providers and keeps the ranked preference in attribution", async (t) => {
  const failed = fakeProvider({
    name: "gemini",
    model: "gemini-model",
    complete: async () => {
      throw new ProviderError("provider_unavailable", true);
    },
  });
  const f = routingFixture([fakeProvider(), failed]);

  t.after(() => f.client.close());
  await f.admin(f.teamA, "PUT", {
    expectedRevision: 0,
    config: configuration("cheapest"),
  });

  const fallback = await f.chat(f.teamA);
  const terminal = f.events.find((event) => event.kind === "request")!;

  assert.equal(fallback.statusCode, 200);
  assert.equal(fallback.headers["x-tomato-provider"], "openai");
  assert.equal(fallback.headers["x-tomato-fallback"], "true");
  assert.equal(terminal.preferredProvider, "gemini");
  assert.equal(terminal.routingStrategy, "cheapest");

  const single = configuration();

  single.defaultPolicy.candidates = [single.defaultPolicy.candidates[1]!];
  await f.admin(f.teamA, "PUT", { expectedRevision: 1, config: single });

  const exhausted = await f.chat(f.teamA);
  const disallowed = await f.chat(f.teamA, "openai-model");
  const chaos = await f.chat(
    f.teamA,
    "auto",
    undefined,
    false,
    "fail-provider=gemini",
  );

  assert.equal(exhausted.statusCode, 503);
  assert.equal(exhausted.headers["x-tomato-provider"], undefined);
  assert.equal(disallowed.statusCode, 400);
  assert.equal(disallowed.json().error.code, "routing_model_not_allowed");
  assert.equal(chaos.statusCode, 503);
});

test("unknown routes, invalid labels and unavailable policy storage fail before provider execution", async (t) => {
  const f = routingFixture();

  t.after(() => f.client.close());

  assert.equal(
    (await f.chat(f.teamA, "auto", "missing")).json().error.code,
    "routing_route_not_found",
  );
  assert.equal(
    (await f.chat(f.teamA, "auto", "private@example.com")).json().error.code,
    "invalid_routing_route",
  );
  assert.equal(f.budget.records.size, 0);

  f.store.get = async () => {
    throw new Error("postgresql://private:secret@host");
  };

  const unavailable = await f.chat(f.teamA);

  assert.equal(unavailable.statusCode, 503);
  assert.equal(unavailable.json().error.code, "routing_unavailable");
  assert.doesNotMatch(unavailable.body, /private|secret|postgresql/);
  assert.equal(f.budget.records.size, 0);
});

test("admin policy management rejects non-admin keys, invalid input and stale revisions", async (t) => {
  const f = routingFixture();
  const url = `/api/admin/teams/${f.teamA}/routing`;

  t.after(() => f.client.close());

  assert.equal((await f.client.request(url)).statusCode, 401);
  assert.equal(
    (
      await f.client.request({
        url,
        headers: { authorization: `Bearer ${f.keys[f.teamA]}` },
      })
    ).statusCode,
    401,
  );
  assert.equal((await f.admin(randomUUID())).statusCode, 404);
  assert.equal((await f.admin("bad-id")).statusCode, 400);
  assert.equal((await f.admin(f.teamA)).json().revision, 0);

  for (const config of [
    { ...configuration(), extra: "private" },
    { ...configuration(), defaultPolicy: { ...policy(), strategy: "guess" } },
    { ...configuration(), defaultPolicy: { ...policy(), candidates: [] } },
    {
      ...configuration(),
      defaultPolicy: {
        ...policy(),
        candidates: [policy().candidates[0], policy().candidates[0]],
      },
    },
    {
      ...configuration(),
      defaultPolicy: {
        strategy: "quality",
        candidates: [{ provider: "openai", model: "openai-model" }],
      },
    },
    {
      ...configuration(),
      defaultPolicy: {
        strategy: "quality",
        candidates: [
          { provider: "openai", model: "openai-model", qualityScore: 2 },
        ],
      },
    },
    { ...configuration(), routes: [{ name: "default", policy: policy() }] },
    {
      ...configuration(),
      routes: [
        { name: "same", policy: policy() },
        { name: "same", policy: policy() },
      ],
    },
    {
      ...configuration(),
      defaultPolicy: {
        ...policy(),
        candidates: [{ provider: "openai", model: "unknown" }],
      },
    },
  ]) {
    assert.equal(
      (await f.admin(f.teamA, "PUT", { expectedRevision: 0, config }))
        .statusCode,
      400,
    );
  }

  const written = await f.admin(f.teamA, "PUT", {
    expectedRevision: 0,
    config: configuration(),
  });
  const stale = await f.admin(f.teamA, "PUT", {
    expectedRevision: 0,
    config: configuration("quality"),
  });
  const other = await f.admin(f.teamB);

  assert.equal(written.statusCode, 200);
  assert.equal(written.headers["cache-control"], "no-store");
  assert.equal(written.json().inference_enforced, true);
  assert.equal(stale.statusCode, 409);
  assert.equal(other.json().revision, 0);
  assert.equal(
    (await f.admin(f.teamA)).json().config.defaultPolicy.strategy,
    "priority",
  );
});

test("unknown admin storage errors are sanitized", async (t) => {
  const fake = fakeRoutingStore();

  fake.store.get = async () => {
    throw new Error("private password");
  };

  const f = routingFixture(undefined, fake.store);

  t.after(() => f.client.close());

  const response = await f.admin(f.teamA);

  assert.equal(response.statusCode, 503);
  assert.doesNotMatch(response.body, /private|password/);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.ok(routingAdmin.length >= 32);
});
