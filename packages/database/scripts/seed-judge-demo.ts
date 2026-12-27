import { createHash, randomBytes } from "node:crypto";
import {
  judgeDemo,
  routingConfigurationSchema,
  topicPolicySchema,
} from "@tomato/contracts";
import { createDatabase, createTraceStore } from "../src/index.js";
import {
  demoReservationId,
  demoSpend,
  judgeDemoTraces,
} from "./judge-demo-traces.js";

const main = async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");

  if (
    url.protocol !== "postgresql:" ||
    url.hostname !== "judge-postgres" ||
    url.username !== "judge" ||
    url.pathname !== "/judge"
  )
    throw new Error("The walkthrough seed is restricted to the sandbox");

  const { teamId, teamName } = judgeDemo;
  const database = createDatabase(url.href);
  const budgetMonth = new Date(demoSpend.createdAt);
  const usedTokens = BigInt(demoSpend.inputTokens + demoSpend.outputTokens);
  const fingerprint = createHash("sha256").update("judge-demo").digest("hex");
  const pricingVersion = `pricing-v1-${fingerprint}`;
  const routing = routingConfigurationSchema.parse({
    schemaVersion: 1,
    defaultPolicy: {
      strategy: "priority",
      candidates: [
        { provider: "openai", model: "openai-demo" },
        { provider: "gemini", model: "gemini-demo" },
      ],
    },
    routes: [],
  });
  const topics = topicPolicySchema.parse({
    schemaVersion: 1,
    topics: [{ id: "gambling", phrases: ["gambling"] }],
  });

  budgetMonth.setUTCDate(1);
  budgetMonth.setUTCHours(0, 0, 0, 0);

  try {
    await database.db.$transaction(async (tx) => {
      await tx.team.createMany({
        data: [{ id: teamId, name: teamName }],
        skipDuplicates: true,
      });
      await tx.teamBudget.createMany({
        data: [
          { teamId, tokenLimit: 100_000n, nanorupeeLimit: 40_000_000_000n },
        ],
        skipDuplicates: true,
      });
      await tx.teamRoutingPolicy.createMany({
        data: [{ teamId, revision: 1, config: routing }],
        skipDuplicates: true,
      });
      await tx.teamTopicPolicy.createMany({
        data: [{ teamId, revision: 1, config: topics }],
        skipDuplicates: true,
      });
      await tx.apiKey.createMany({
        data: [
          {
            id: "00000000-0000-4000-8000-000000000151",
            teamId,
            name: "Sample support key",
            prefix: "demo-support",
            digest: randomBytes(32).toString("hex"),
            rpm: 60,
          },
        ],
        skipDuplicates: true,
      });
      await tx.budgetAccount.createMany({
        data: [
          {
            teamId,
            periodStart: budgetMonth,
            spentTokens: usedTokens,
            spentNanorupees: demoSpend.nanorupees,
          },
        ],
        skipDuplicates: true,
      });
      await tx.budgetReservation.createMany({
        data: [
          {
            teamId,
            id: demoReservationId,
            periodStart: budgetMonth,
            state: "settled",
            tokens: usedTokens,
            nanorupees: demoSpend.nanorupees,
            createdAt: demoSpend.createdAt,
            fingerprint,
            pricingVersion,
            pricingSnapshot: { version: pricingVersion },
          },
        ],
        skipDuplicates: true,
      });
      await tx.budgetSettlement.createMany({
        data: [
          {
            teamId,
            reservationId: demoReservationId,
            tokens: usedTokens,
            nanorupees: demoSpend.nanorupees,
            overrun: false,
            createdAt: demoSpend.createdAt,
            usage: {
              inputTokens: String(demoSpend.inputTokens),
              cachedInputTokens: "0",
              outputTokens: String(demoSpend.outputTokens),
            },
          },
        ],
        skipDuplicates: true,
      });
    });

    const traces = createTraceStore(database.db);

    for (const event of judgeDemoTraces) {
      if ((await traces.persist(event)) === "conflict")
        throw new Error("Unexpected walkthrough trace conflict");
    }

    console.log("Walkthrough sample data is ready");
  } finally {
    await database.close();
  }
};

main().catch(() => {
  console.error("Walkthrough sample data could not be seeded");
  process.exitCode = 1;
});
