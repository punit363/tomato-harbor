import type { BudgetView } from "@tomato/database";
import { formatUnits } from "../pricing/decimal.js";

export const presentBudget = (view: BudgetView) => ({
  teamId: view.teamId,
  period_start: view.periodStart.toISOString().slice(0, 10),
  period_timezone: "UTC",
  limits: {
    tokens: view.limits.tokens?.toString() ?? null,
    inr:
      view.limits.nanorupees === null
        ? null
        : formatUnits(view.limits.nanorupees),
  },
  spent: {
    tokens: view.spent.tokens.toString(),
    inr: formatUnits(view.spent.nanorupees),
  },
  held: {
    tokens: view.held.tokens.toString(),
    inr: formatUnits(view.held.nanorupees),
  },
  available: {
    tokens: view.available.tokens?.toString() ?? null,
    inr:
      view.available.nanorupees === null
        ? null
        : formatUnits(view.available.nanorupees),
  },
  inference_enforced: false,
});
