import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  createBudgetStore,
  createDatabase,
  createIdentityStore,
} from "@tomato/database";
import { z } from "zod";
import { readConfig } from "../config.js";
import { inrLimit } from "../budgets/budget.schemas.js";
import { createGatewayRedis } from "../redis/redis-client.js";
import { createShadowClient } from "./shadow-client.js";
import { createShadowConsumer } from "./shadow-consumer.js";
import { runShadow } from "./run-shadow.js";

const settings = z.object({
  SHADOW_GATEWAY_ORIGIN: z.url(),
  SHADOW_TEAM_KEY: z.string().regex(/^tm_[A-Za-z0-9_-]{43}$/),
  SHADOW_BILLING_TEAM_ID: z.uuid().transform((value) => value.toLowerCase()),
  SHADOW_MAX_BUDGET_INR: inrLimit.refine((amount) => amount > 0n),
});

const main = async () => {
  const env = readConfig(process.env);
  const worker = settings.safeParse(process.env);
  const shadow = env.TOMATO_EXPERIMENTS_JSON.shadow;

  if (
    !worker.success ||
    !shadow ||
    !env.DATABASE_URL ||
    !env.REDIS_URL ||
    worker.data.SHADOW_BILLING_TEAM_ID === shadow.teamId
  )
    throw new Error(
      "Shadow worker needs a separate, budget-limited billing team",
    );

  const db = createDatabase(env.DATABASE_URL);
  const redis = createGatewayRedis(env.REDIS_URL);
  const abort = new AbortController();
  const stop = () => abort.abort();

  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);

  try {
    const client = createShadowClient(
      {
        origin: worker.data.SHADOW_GATEWAY_ORIGIN,
        key: worker.data.SHADOW_TEAM_KEY,
        billingTeam: worker.data.SHADOW_BILLING_TEAM_ID,
        maximum: worker.data.SHADOW_MAX_BUDGET_INR,
        settings: shadow,
      },
      createIdentityStore(db.db),
      createBudgetStore(db.db),
    );
    const consumer = createShadowConsumer(redis, `shadow-${randomUUID()}`);
    let initialized = false;

    while (!abort.signal.aborted) {
      try {
        if (!initialized) {
          await consumer.initialize();
          initialized = true;
        }

        const item = await consumer.next();

        if (item) {
          if (item.job) await runShadow(item.job, shadow, db.db, client);

          await consumer.acknowledge(item.id);
        }
      } catch {
        initialized = false;
        console.error("Shadow worker cycle failed");
      }

      await sleep(500, undefined, { signal: abort.signal }).catch(
        () => undefined,
      );
    }
  } finally {
    redis.close();
    await db.close();
  }
};

void main().catch(() => {
  console.error(
    "Shadow worker could not start. Check worker, Redis, and database settings.",
  );
  process.exitCode = 1;
});
