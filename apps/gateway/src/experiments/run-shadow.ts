import type { createDatabase } from "@tomato/database";
import {
  SHADOW_MAX_AGE_MS,
  shadowPrompts,
  type ShadowJob,
} from "./shadow-job.js";
import type { ShadowSettings } from "./settings.js";

type Database = ReturnType<typeof createDatabase>["db"];

export interface ShadowResult {
  status: "success" | "error" | "invalid" | "blocked";
  candidateMs: number;
  candidateValid: boolean | null;
  candidateNanorupees: bigint | null;
}

export const runShadow = async (
  job: ShadowJob,
  settings: ShadowSettings,
  store: Database,
  call: (prompt: string) => Promise<ShadowResult>,
) => {
  const age = Date.now() - job.enqueuedAt;

  if (
    age < 0 ||
    age >= SHADOW_MAX_AGE_MS ||
    job.teamId !== settings.teamId ||
    job.experimentId !== settings.id ||
    job.primaryProvider === settings.provider
  )
    return;

  const created = await store.shadowComparison.createMany({
    data: {
      requestId: job.requestId,
      experimentId: job.experimentId,
      teamId: job.teamId,
      intent: job.intent,
      primaryProvider: job.primaryProvider,
      primaryMs: job.primaryMs,
      primaryValid: job.primaryValid,
      candidateProvider: settings.provider,
      status: "started",
    },
    skipDuplicates: true,
  });

  if (!created.count) return;

  // A crash after the durable claim remains unknown. Re-delivery cannot trigger more spend.
  const outcome = await call(shadowPrompts[job.intent]);

  await store.shadowComparison.update({
    where: { requestId: job.requestId },
    data: outcome,
  });
};
