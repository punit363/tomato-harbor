import assert from "node:assert/strict";
import { digestKey } from "../../apps/gateway/src/services/api-keys.service.js";
import { openFixture, type GatewayFixture } from "./gateway-fixture.js";

const teamKey = async (response: Response) => {
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("cache-control"), "no-store");

  const body = await response.json();

  assert.deepEqual(Object.keys(body), ["api_key"]);
  assert.match(body.api_key, /^tm_[A-Za-z0-9_-]{43}$/);

  return body.api_key as string;
};

const chat = (
  fixture: GatewayFixture,
  key: string,
  content: string,
  chaos?: string,
) =>
  fixture.request("/v1/chat/completions", {
    key,
    chaos,
    body: {
      model: "auto",
      messages: [{ role: "user", content }],
      max_completion_tokens: 4,
    },
  });

export const verifyContest = async (
  fixture: GatewayFixture,
  databaseUrl: string,
  redisUrl: string,
) => {
  const { request, calls, identity, db, budget } = fixture;
  const disabled = await openFixture(databaseUrl, redisUrl, false);

  try {
    assert.equal(
      (await disabled.request("/api/eval/team", { body: {} })).status,
      404,
    );
    assert.equal((await disabled.request("/api/eval/providers")).status, 404);
    assert.deepEqual(await (await request("/api/eval/providers")).json(), {
      providers: ["openai", "gemini"],
    });

    const empty = await teamKey(
      await request("/api/eval/team", { method: "POST" }),
    );
    const deniedByBudget = await chat(fixture, empty, "Hello from fixture");

    assert.equal(deniedByBudget.status, 429);
    assert.equal((await deniedByBudget.json()).error.code, "budget_exhausted");
    assert.equal(
      (await chat(disabled, empty, "Hello from fixture")).status,
      401,
    );
    assert.equal(calls.openai + calls.gemini, 0);

    const constrained = await teamKey(
      await request("/api/eval/team", {
        body: { rpm: 2, budget_inr: 0.01, blocked_topics: [" Gambling "] },
      }),
    );
    const blocked = await chat(fixture, constrained, "Describe gambling");

    assert.equal(blocked.status, 403);
    assert.equal((await blocked.json()).error.code, "topic_blocked");
    assert.equal(calls.openai + calls.gemini, 0);

    const fallback = await chat(
      fixture,
      constrained,
      "Hello from fixture",
      "openai",
    );

    if (!fallback.ok) {
      throw new Error(
        `Contest fallback returned ${fallback.status} with ${(await fallback.json()).error?.code}`,
      );
    }

    assert.equal((await fallback.json()).model, "gemini-fixture");
    assert.equal(calls.openai, 0);
    assert.equal(calls.gemini, 1);

    const rateLimited = await chat(fixture, constrained, "Hello again");

    assert.equal(rateLimited.status, 429);
    assert.equal((await rateLimited.json()).error.code, "rate_limit_exceeded");

    const stored = await identity.authenticate(digestKey(constrained));

    assert.ok(stored?.contest);
    const usage = await budget.get(stored.teamId);

    assert.equal(usage?.spent.tokens, 6n);
    assert.equal(usage?.spent.nanorupees, 640_000n);
    assert.equal(usage?.held.nanorupees, 0n);

    const snapshot = await identity.authenticate(digestKey(constrained), true);

    assert.equal(snapshot?.chatPolicies?.topics?.revision, 1);

    const standardKey = await fixture.regularKey();
    const standard = await identity.authenticate(digestKey(standardKey), true);

    assert.ok(standard?.chatPolicies);
    assert.equal(standard.chatPolicies.topics, null);

    await db.teamTopicPolicy.create({
      data: {
        teamId: standard.teamId,
        revision: 1,
        config: {
          schemaVersion: 1,
          topics: [{ id: "updated", phrases: ["fresh policy marker"] }],
        },
      },
    });

    assert.equal(
      (await chat(fixture, standardKey, "fresh policy marker")).status,
      403,
    );
    assert.equal(
      await identity.revokeKey(standard.teamId, standard.keyId),
      true,
    );
    assert.equal(
      (await chat(fixture, standardKey, "fresh policy marker")).status,
      401,
    );

    const normalized = await budget.configure(stored.teamId, {
      tokens: null,
      nanorupees: null,
    });

    assert.equal(normalized?.limits.nanorupees, 10_000_000n);

    const [a, b] = await Promise.all([
      request("/api/eval/team", { body: { budget_inr: 0.01 } }),
      request("/api/eval/team", { body: { budget_inr: 0.01 } }),
    ]);

    assert.deepEqual([a.status, b.status].sort(), [201, 429]);
    assert.equal(
      (await request("/api/eval/team", { body: { rpm: -1 } })).status,
      400,
    );
    assert.equal(
      (await request("/api/eval/team", { body: { budget_inr: 0.01 } })).status,
      429,
    );
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        await teamKey(await request("/api/eval/team", { body: {} }));
      }),
    );
    assert.equal((await request("/api/eval/team", { body: {} })).status, 429);

    await db.team.update({
      where: { id: stored.teamId },
      data: { contestExpiresAt: new Date(Date.now() - 1000) },
    });
    assert.equal((await chat(fixture, constrained, "Expired")).status, 401);
    assert.equal(calls.gemini, 1);
  } finally {
    await disabled.close();
  }

  console.log(
    "Contest hooks passed enable/disable, enrollment races and limits, topic blocking, RPM, fallback, expiry, zero-budget rejection, and exact settlement.",
  );
};
