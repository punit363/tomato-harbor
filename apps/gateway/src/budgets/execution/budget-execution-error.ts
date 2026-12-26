export class BudgetExecutionError extends Error {
  constructor(
    readonly code:
      | "budget_exhausted"
      | "budget_unavailable"
      | "budget_model_not_configured"
      | "budget_request_unsupported",
    readonly status: 400 | 429 | 503,
  ) {
    super(code);
    this.name = "BudgetExecutionError";
  }
}
