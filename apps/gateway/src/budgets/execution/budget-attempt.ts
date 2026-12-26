import { emitTrace } from "../../tracing/trace.context.js";
import { randomUUID } from "node:crypto";
import { BudgetError, type BudgetStore } from "@tomato/database";
import type {
  ChatRequest,
  LLMProvider,
} from "../../providers/provider.types.js";
import type { PricingCatalog } from "../../pricing/pricing-catalog.js";
import { createBudgetAccounting } from "../budget-accounting.service.js";
import { planBudgetAttempt, type ModelLimits } from "./model-limits.js";
import { BudgetExecutionError } from "./budget-execution-error.js";
import type { normalizedUsage } from "./provider-usage.js";

export interface BudgetExecution {
  store?: BudgetStore;
  catalog?: PricingCatalog;
  limits?: ModelLimits;
  teamId: string;
  requestId: string;
}

export const beginBudgetAttempt = async (
  provider: LLMProvider,
  request: ChatRequest,
  context: BudgetExecution,
  signal?: AbortSignal,
) => {
  signal?.throwIfAborted();

  const store = context.store;

  if (!store) throw new BudgetExecutionError("budget_unavailable", 503);

  const plan = planBudgetAttempt(
    provider,
    request,
    context.catalog,
    context.limits,
  );
  const accounting = createBudgetAccounting(store, plan.catalog);
  const id = randomUUID();
  const report = (event: string) =>
    console.error(
      JSON.stringify({
        event,
        teamId: context.teamId,
        reservationId: id,
        requestId: context.requestId,
      }),
    );
  const release = async () => {
    try {
      await store.release(context.teamId, id);
      emitTrace({ kind: "budget", reservationId: id, status: "released" });
    } catch (error) {
      if (!(
        error instanceof BudgetError &&
        error.code === "budget_reservation_not_found"
      )) {
        report("budget_release_failed");
        emitTrace({
          kind: "budget",
          reservationId: id,
          status: "release_failed",
        });
      }
    }
  };

  try {
    const reservation = await accounting.reserve(
      context.teamId,
      id,
      plan.bounds,
    );

    if (reservation.state !== "reserved")
      throw new BudgetExecutionError("budget_unavailable", 503);
  } catch (error) {
    if (error instanceof BudgetError) {
      throw new BudgetExecutionError(
        error.code === "budget_exhausted"
          ? "budget_exhausted"
          : "budget_unavailable",
        error.code === "budget_exhausted" ? 429 : 503,
      );
    }

    // A failed response may follow a committed hold. No provider was invoked.
    if (!(error instanceof BudgetExecutionError)) await release();

    throw new BudgetExecutionError("budget_unavailable", 503);
  }

  return {
    request: plan.request,
    finish: async (
      started: boolean,
      usage: ReturnType<typeof normalizedUsage>,
    ) => {
      if (!started) {
        await release();
        return;
      }

      if (usage) {
        if (
          usage.inputTokens > plan.bounds.inputTokens ||
          usage.outputTokens > plan.bounds.outputTokens
        ) {
          report("budget_model_bound_exceeded");
        }

        try {
          const settled = await accounting.settle(context.teamId, id, {
            provider: provider.name,
            model: provider.model,
            ...usage,
          });
          emitTrace({
            kind: "budget",
            reservationId: id,
            status: "settled",
            ...usage,
            totalNanorupees: settled.settlement?.nanorupees.toString(),
            pricingVersion: plan.catalog.version,
          });
          return;
        } catch {
          report("budget_settlement_failed");
        }
      }

      try {
        await store.markUncertain(context.teamId, id);
      } catch {
        report("budget_uncertain_update_failed");
      }

      emitTrace({
        kind: "budget",
        reservationId: id,
        status: "uncertain",
        pricingVersion: plan.catalog.version,
      });
      report("budget_usage_uncertain");
    },
  };
};
