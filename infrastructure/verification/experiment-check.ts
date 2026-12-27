import { circuitKey } from "../../apps/gateway/src/breaker/redis-circuit.store.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  createBudgetStore,
  createDatabase,
  createIdentityStore,
  createTraceStore,
} from "../../packages/database/dist/index.js";
import {
  digestKey,
  generateKey,
} from "../../apps/gateway/src/services/api-keys.service.js";
import { createGatewayRedis } from "../../apps/gateway/src/redis/redis-client.js";
import { createShadowConsumer } from "../../apps/gateway/src/experiments/shadow-consumer.js";
import { createShadowClient } from "../../apps/gateway/src/experiments/shadow-client.js";
import { runShadow } from "../../apps/gateway/src/experiments/run-shadow.js";
import { experimentBucket } from "../../apps/gateway/src/experiments/assignment.js";
import { createTraceWorker } from "../../apps/trace-worker/src/worker.js";
import { createTraceStream } from "../../apps/trace-worker/src/redis/stream.js";
import { createWorkerRedis } from "../../apps/trace-worker/src/redis/client.js";
import { verifyDatabase } from "./database-check.js";
import { waitFor, withDisposableStores } from "./disposable-stores.js";
import { openFixture } from "./gateway-fixture.js";

await withDisposableStores(async ({ databaseUrl, redisUrl }) => {
  await verifyDatabase(databaseUrl);

  const database = createDatabase(databaseUrl);
  const identity = createIdentityStore(database.db);
  const budgets = createBudgetStore(database.db);
  const redis = createGatewayRedis(redisUrl);
  const traceRedis = createWorkerRedis(redisUrl);
  const primary = generateKey();
  const billing = generateKey();

  try {
    const team = await identity.createTeam("Experiment fixture", {
      digest: primary.digest,
      prefix: primary.prefix,
      name: "Fixture primary",
      rpm: 30,
    });
    const worker = await identity.createTeam("Synthetic separate billing", {
      digest: billing.digest,
      prefix: billing.prefix,
      name: "Fixture worker",
      rpm: 30,
    });

    for (const id of [team.teamId, worker.teamId])
      await budgets.configure(id, { tokens: null, nanorupees: 100_000_000n });

    const id = randomUUID();
    const ab = {
      id,
      teamId: team.teamId,
      a: "openai",
      b: "gemini",
      variantBPercent: 50,
    } as const;
    const shadow = {
      id,
      teamId: team.teamId,
      provider: "gemini",
      model: "gemini-fixture",
      samplePercent: 100,
    } as const;
    const fixture = await openFixture(
      databaseUrl,
      redisUrl,
      true,
      false,
      false,
      { ab: [ab], shadow },
    );
    const consumer = createShadowConsumer(redis, "experiment-fixture");

    try {
      await consumer.initialize();

      const sessionFor = (a: boolean) => {
        let session: string;

        do {
          session = randomUUID();
        } while (experimentBucket(id, team.teamId, session) >= 50 !== a);

        return session;
      };
      const a = sessionFor(true);
      const b = sessionFor(false);
      const chat = (session: string, question: string, model = "auto") =>
        fixture.request("/v1/chat/completions", {
          key: primary.apiKey,
          session,
          body: {
            model,
            messages: [{ role: "user", content: question }],
            max_completion_tokens: 4,
          },
        });

      for (const session of [a, a, b]) {
        const response = await chat(
          session,
          "General fixture text outside the FAQ catalogue.",
        );

        assert.equal(response.status, 200);
        assert.equal(
          response.headers.get("x-tomato-provider"),
          session === a ? "openai" : "gemini",
        );
        await response.body?.cancel();
      }

      const faq = await chat(a, "What is the refund policy?");

      assert.equal(faq.status, 200);
      assert.equal(faq.headers.get("x-tomato-provider"), "openai");
      await faq.body?.cancel();

      const item = await waitFor(
        "Shadow job",
        async () => (await consumer.next()) || false,
      );

      assert.ok(item.job);
      assert.equal(item.job.intent, "refund-policy");
      assert.equal(item.job.requestId, faq.headers.get("x-request-id"));

      const call = createShadowClient(
        {
          origin: fixture.origin,
          key: billing.apiKey,
          billingTeam: worker.teamId,
          maximum: 100_000_000n,
          settings: shadow,
        },
        identity,
        budgets,
      );

      await runShadow(item.job, shadow, database.db, call);
      await runShadow(item.job, shadow, database.db, call);
      await consumer.acknowledge(item.id);

      assert.equal(await consumer.next(), undefined);
      const charged = await budgets.get(worker.teamId);

      assert.equal(charged?.spent.nanorupees, 640_000n);
      assert.equal(charged?.spent.tokens, 6n);
      const blocked = await createShadowClient(
        {
          origin: fixture.origin,
          key: billing.apiKey,
          billingTeam: worker.teamId,
          maximum: 1n,
          settings: shadow,
        },
        identity,
        budgets,
      )("What is the refund policy?");

      assert.equal(blocked.status, "blocked");

      await redis.send("HSET", [
        circuitKey({ name: "openai", model: "openai-fixture" }),
        "state",
        "open",
        "until",
        String(Date.now() + 25_000),
      ]);
      const failover = await chat(
        a,
        "General fixture text outside the FAQ catalogue.",
      );

      assert.equal(failover.status, 200);
      assert.equal(failover.headers.get("x-tomato-provider"), "gemini");
      assert.equal(failover.headers.get("x-tomato-fallback"), "true");
      await failover.body?.cancel();

      await fixture.traces!.flush();
      const traceWorker = createTraceWorker(
        createTraceStream(traceRedis, "experiments"),
        createTraceStore(database.db),
      );

      for (let pass = 0; pass < 3; pass++) await traceWorker.tick();

      const path = (feature: string, scopedTeam = team.teamId) =>
        `/api/admin/experiments/${feature}?teamId=${scopedTeam}&experimentId=${id}`;

      assert.equal(
        (await fixture.request(path("ab"), { key: primary.apiKey })).status,
        401,
      );
      const read = async (feature: string, scopedTeam?: string) => {
        const response = await fixture.request(path(feature, scopedTeam), {
          key: fixture.adminKey,
        });

        assert.equal(response.status, 200);

        return response.json();
      };
      const directory = (scope: string, key: string) =>
        fixture.request(`/api/admin/experiments?teamId=${scope}`, { key });
      const configured = await directory(team.teamId, fixture.adminKey!);

      assert.equal(configured.status, 200);
      assert.equal((await configured.json()).ab.id, id);
      assert.deepEqual(
        await (await directory(worker.teamId, fixture.adminKey!)).json(),
        {
          ab: null,
          shadow: null,
        },
      );
      assert.equal((await directory(team.teamId, primary.apiKey)).status, 401);

      const metrics = await read("ab");

      assert.deepEqual(
        metrics.items.map(
          (x: {
            variant: string;
            requests: string;
            servingOpenai: string;
            servingGemini: string;
            confirmedNanorupees: string;
          }) => [
            x.variant,
            x.requests,
            x.servingOpenai,
            x.servingGemini,
            x.confirmedNanorupees,
          ],
        ),
        [
          ["a", "4", "3", "1", "2560000"],
          ["b", "1", "0", "1", "640000"],
        ],
      );

      assert.equal(metrics.items[0].fallbackRate, 0.25);
      assert.deepEqual((await read("ab", worker.teamId)).items, []);
      const report = await read("shadow");

      assert.equal(report.items.length, 1);
      assert.equal(report.items[0].validityAgreement, true);
      assert.equal(report.items[0].candidateNanorupees, "640000");
      assert.equal(report.items[0].primaryConfirmedNanorupees, "640000");
      assert.equal(await database.db.shadowComparison.count(), 1);
      console.log(
        "Sticky variants, trace-backed metrics, FAQ-only shadow, budget isolation, and replay safety passed.",
      );
    } finally {
      await fixture.close();
    }
  } finally {
    traceRedis.close();
    redis.close();
    await database.close();
  }
});
