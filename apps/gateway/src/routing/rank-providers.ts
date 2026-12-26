import { createHash } from "node:crypto";
import type { RoutingPolicy } from "@tomato/contracts";
import type { RoutingStore } from "@tomato/database";
import type { ChatRequest, LLMProvider } from "../providers/provider.types.js";
import type { PricingCatalog } from "../pricing/pricing-catalog.js";
import {
  planBudgetAttempt,
  type ModelLimits,
} from "../budgets/execution/model-limits.js";
import { quoteTokens } from "../pricing/quote.service.js";
import { RoutingError } from "./routing-error.js";

export type RankingBasis =
  | "explicit_model"
  | "configured_priority"
  | "price_quote"
  | "observed_latency"
  | "operator_quality"
  | "insufficient_observations";

export const rankProviders = async (
  policy: RoutingPolicy,
  configured: readonly LLMProvider[],
  request: ChatRequest,
  model: string,
  store: RoutingStore,
  catalog?: PricingCatalog,
  limits?: ModelLimits,
): Promise<{ providers: LLMProvider[]; basis: RankingBasis }> => {
  const candidates = policy.candidates.flatMap((candidate) => {
    const provider = configured.find(
      (item) =>
        item.name === candidate.provider && item.model === candidate.model,
    );

    return provider ? [{ provider, quality: candidate.qualityScore }] : [];
  });
  const knownModel = configured.some((provider) => provider.model === model);
  const explicit = candidates.find(
    (candidate) => candidate.provider.model === model,
  )?.provider;

  if (knownModel && !explicit) {
    throw new RoutingError("routing_model_not_allowed", 400);
  }

  let firstFailure: unknown;
  const eligible = candidates.flatMap((candidate) => {
    try {
      const plan = planBudgetAttempt(
        candidate.provider,
        request,
        catalog,
        limits,
      );

      return [{ ...candidate, plan }];
    } catch (error) {
      firstFailure ??= error;

      return [];
    }
  });

  if (
    explicit &&
    !eligible.some((candidate) => candidate.provider === explicit)
  ) {
    // An explicit model cannot silently become a different model before execution.
    planBudgetAttempt(explicit, request, catalog, limits);
  }

  if (!eligible.length)
    throw firstFailure ?? new RoutingError("routing_unavailable", 503);

  let basis: RankingBasis = "configured_priority";
  let ordered = eligible;

  if (policy.strategy === "cheapest") {
    const priced = eligible.map((candidate) => ({
      ...candidate,
      cost: BigInt(
        quoteTokens(candidate.plan.catalog, candidate.plan.bounds)
          .totalNanorupees,
      ),
    }));

    ordered = priced.sort((a, b) =>
      a.cost < b.cost ? -1 : a.cost > b.cost ? 1 : 0,
    );
    basis = "price_quote";
  } else if (policy.strategy === "quality") {
    ordered = [...eligible].sort((a, b) => b.quality! - a.quality!);
    basis = "operator_quality";
  } else if (policy.strategy === "fastest") {
    const targets = eligible.map(({ provider }) => ({
      provider: provider.name,
      modelHash: createHash("sha256").update(provider.model).digest("hex"),
    }));
    const observations = await store.latencies(targets).catch(() => []);
    const measured = eligible.map((candidate, index) => ({
      ...candidate,
      observation: observations.find(
        (observation) =>
          observation.provider === targets[index]!.provider &&
          observation.modelHash === targets[index]!.modelHash,
      ),
    }));

    if (
      measured.every(
        (candidate) =>
          candidate.observation &&
          candidate.observation.samples >= 3 &&
          Number.isFinite(candidate.observation.p50Ms) &&
          candidate.observation.p50Ms >= 0,
      )
    ) {
      ordered = measured.sort(
        (a, b) => a.observation!.p50Ms - b.observation!.p50Ms,
      );
      basis = "observed_latency";
    } else {
      basis = "insufficient_observations";
    }
  }

  const providers = ordered.map((candidate) => candidate.provider);

  if (explicit) {
    return {
      providers: [
        explicit,
        ...providers.filter((provider) => provider !== explicit),
      ],
      basis: "explicit_model",
    };
  }

  return { providers, basis };
};
