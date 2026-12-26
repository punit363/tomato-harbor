import type { RequestHandler } from "express";
import type { BudgetStore } from "@tomato/database";
import {
  budgetInputSchema,
  budgetTeamSchema,
} from "../budgets/budget.schemas.js";
import { presentBudget } from "../budgets/budget.presenter.js";

export const createBudgetController =
  (operation: "get" | "configure", store?: BudgetStore): RequestHandler =>
  async (request, reply) => {
    reply.header("cache-control", "no-store");

    const params = budgetTeamSchema.safeParse(request.params);
    const body =
      operation === "configure"
        ? budgetInputSchema.safeParse(request.body)
        : undefined;

    if (!params.success || (body && !body.success)) {
      reply.status(400).json({
        error: {
          message: "Invalid team budget configuration.",
          type: "invalid_request_error",
          code: "invalid_budget",
          param: null,
        },
      });
      return;
    }

    if (!store) {
      reply.status(503).json({
        error: {
          message: "Budget storage unavailable.",
          type: "server_error",
          code: "budget_unavailable",
          param: null,
        },
      });
      return;
    }

    try {
      const view = body?.success
        ? await store.configure(params.data.teamId, {
            tokens: body.data.token_limit,
            nanorupees: body.data.budget_inr,
          })
        : await store.get(params.data.teamId);

      if (!view) {
        reply.status(404).json({
          error: {
            message: "Team budget not found.",
            type: "invalid_request_error",
            code: "budget_team_not_found",
            param: null,
          },
        });
        return;
      }

      reply.json(presentBudget(view));
    } catch {
      // Driver failures may contain connection details. Never expose them.
      reply.status(503).json({
        error: {
          message: "Budget storage unavailable.",
          type: "server_error",
          code: "budget_unavailable",
          param: null,
        },
      });
    }
  };
