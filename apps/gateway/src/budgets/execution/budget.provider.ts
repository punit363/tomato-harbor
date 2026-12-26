import type { LLMProvider } from "../../providers/provider.types.js";
import { beginBudgetAttempt, type BudgetExecution } from "./budget-attempt.js";
import { normalizedUsage, createUsageCollector } from "./provider-usage.js";

export const providerWithBudget = (
  provider: LLMProvider,
  context: BudgetExecution,
): LLMProvider => ({
  name: provider.name,
  model: provider.model,
  complete: async (request, signal) => {
    const attempt = await beginBudgetAttempt(
      provider,
      request,
      context,
      signal,
    );
    let started = false;
    let usage: ReturnType<typeof normalizedUsage>;

    try {
      signal?.throwIfAborted();
      started = true;

      const result = await provider.complete(attempt.request, signal);

      usage = normalizedUsage(result.usage);
      return result;
    } finally {
      await attempt.finish(started, usage);
    }
  },
  // Generator syntax preserves incremental output and cancellation cleanup.
  stream: async function* (request, signal) {
    const attempt = await beginBudgetAttempt(
      provider,
      request,
      context,
      signal,
    );
    const usage = createUsageCollector();
    let started = false;
    let completed = false;

    try {
      signal?.throwIfAborted();
      started = true;

      for await (const chunk of provider.stream(attempt.request, signal)) {
        usage.observe(chunk);
        yield chunk;
      }

      completed = true;
    } finally {
      await attempt.finish(started, completed ? usage.confirmed() : undefined);
    }
  },
});
