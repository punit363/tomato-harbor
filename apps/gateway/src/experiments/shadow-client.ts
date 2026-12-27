import type { createBudgetStore, createIdentityStore } from "@tomato/database";
import { digestKey } from "../services/api-keys.service.js";
import { validShadowAnswer } from "./shadow-job.js";
import type { ShadowSettings } from "./settings.js";
import type { ShadowResult } from "./run-shadow.js";

export const createShadowClient = (
  config: {
    origin: string;
    key: string;
    billingTeam: string;
    maximum: bigint;
    settings: ShadowSettings;
  },
  identity: ReturnType<typeof createIdentityStore>,
  budgets: ReturnType<typeof createBudgetStore>,
) => {
  const origin = new URL(config.origin);

  if (
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    (origin.protocol !== "https:" &&
      origin.origin !== "http://gateway:4000" &&
      !(origin.protocol === "http:" && origin.hostname === "127.0.0.1"))
  )
    throw new Error("Shadow gateway origin is invalid");

  const digest = digestKey(config.key);

  return async (prompt: string): Promise<ShadowResult> => {
    const start = performance.now();
    const result = (
      status: ShadowResult["status"],
      candidateValid: boolean | null = null,
      candidateNanorupees: bigint | null = null,
    ): ShadowResult => ({
      status,
      candidateMs: performance.now() - start,
      candidateValid,
      candidateNanorupees,
    });

    try {
      const key = await identity.authenticate(digest);

      if (
        !key ||
        key.teamId !== config.billingTeam ||
        key.contest ||
        key.rpm === null ||
        key.rpm < 1 ||
        key.rpm > 30
      )
        return result("blocked");

      const budget = await budgets.get(key.teamId);
      const limit = budget?.limits.nanorupees;

      if (
        limit == null ||
        limit <= 0n ||
        limit > config.maximum ||
        budget?.available.nanorupees === 0n
      )
        return result("blocked");

      const response = await fetch(new URL("/v1/chat/completions", origin), {
        method: "POST",
        headers: {
          authorization: `Bearer ${config.key}`,
          "content-type": "application/json",
          "x-tomato-eval": "pinned",
          "x-tomato-eval-provider": config.settings.provider,
          "x-tomato-shadow": "worker",
        },
        body: JSON.stringify({
          model: config.settings.model,
          messages: [{ role: "user", content: prompt }],
          max_completion_tokens: 64,
          stream: false,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      const cost = response.headers.get("x-tomato-eval-cost-nanorupees");
      const confirmed =
        response.headers.get("x-tomato-eval-cost-status") === "confirmed" &&
        cost &&
        /^\d{1,19}$/.test(cost) &&
        BigInt(cost) <= 9223372036854775807n
          ? BigInt(cost)
          : null;

      if (!response.ok) {
        await response.body?.cancel();

        return result("error", null, confirmed);
      }

      const valid = validShadowAnswer(await response.json());

      return result(valid ? "success" : "invalid", valid, confirmed);
    } catch {
      return result("error");
    }
  };
};
