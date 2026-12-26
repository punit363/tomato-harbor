import { randomBytes, randomUUID, createHash } from "node:crypto";
import {
  refundEvaluationPrompt,
  type EvaluationRunInput,
} from "@tomato/contracts";
import {
  createDatabase,
  createEvaluationStore,
  createPromptTemplateStore,
} from "../../src/index.js";

export const evaluationKey = () => {
  const raw = `tm_${randomBytes(32).toString("base64url")}`;

  return {
    digest: createHash("sha256").update(raw).digest("hex"),
    prefix: raw.slice(0, 11),
    name: "Synthetic evaluation key",
    rpm: 30,
  };
};

export const evaluationFixture = async () => {
  const database = createDatabase(process.env.VECTOR_COMPONENT_TEST_URL!);
  const team = await database.db.team.create({
    data: {
      name: "Synthetic evaluation team",
      keys: { create: evaluationKey() },
    },
    include: { keys: true },
  });
  const other = await database.db.team.create({
    data: { name: "Other evaluation team", keys: { create: evaluationKey() } },
    include: { keys: true },
  });
  const prompts = createPromptTemplateStore(database.db);
  const store = createEvaluationStore(database.db);

  await prompts.create(team.id, {
    name: "refund",
    template: refundEvaluationPrompt,
  });
  await prompts.addVersion!(
    team.id,
    "refund",
    1,
    `Be precise. ${refundEvaluationPrompt}`,
  );

  const input = (): EvaluationRunInput => ({
    idempotencyKey: randomUUID(),
    datasetId: "refund-resolution",
    datasetVersion: 1,
    promptName: "refund",
    promptVersions: [1],
    targets: [{ provider: "openai", model: "synthetic-openai" }],
    maxOutputTokens: 128,
  });
  const create = async (value = input()) => {
    const saved = await store.create(team.id, team.keys[0]!.id, value);

    if (typeof saved === "string")
      throw new Error("Synthetic run creation failed");

    return saved.id;
  };
  const cleanup = async () => {
    const where = { teamId: { in: [team.id, other.id] } };

    await database.db.evaluationCaseResult.deleteMany({ where });
    await database.db.evaluationRun.deleteMany({ where });
    await database.db.apiKey.deleteMany({ where });
    await database.db.promptPromotion.deleteMany({ where });
    await database.db.promptProduction.deleteMany({ where });
    await database.db.promptVersion.deleteMany({ where });
    await database.db.promptTemplate.deleteMany({ where });
    await database.db.team.deleteMany({
      where: { id: { in: [team.id, other.id] } },
    });
    await database.close();
  };

  return { database, team, other, prompts, store, input, create, cleanup };
};
