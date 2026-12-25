import type { ChatCompletionChunk } from "openai/resources/chat/completions";
import type { LLMProvider } from "../providers/provider.types.js";
import { createDeadline } from "./deadline.js";

export const attemptTimeouts = { firstResultMs: 10_000, idleMs: 15_000 };
export const establishmentTimeouts = { firstResultMs: 30_000 };

interface TimeoutPolicy {
  firstResultMs: number;
  idleMs?: number;
}

export const providerWithTimeouts = (
  provider: LLMProvider,
  policy: TimeoutPolicy,
): LLMProvider => ({
  name: provider.name,
  model: provider.model,
  complete: async (request, signal) => {
    const deadline = createDeadline(signal);

    deadline.arm(policy.firstResultMs);

    try {
      return await deadline.run(() =>
        provider.complete(request, deadline.signal),
      );
    } finally {
      deadline.dispose();
    }
  },
  // Generators preserve incremental output and early-consumer cancellation.
  stream: async function* (request, signal) {
    const deadline = createDeadline(signal);
    let iterator: AsyncIterator<ChatCompletionChunk> | undefined;
    let received = false;

    deadline.arm(policy.firstResultMs);

    try {
      iterator = provider
        .stream(request, deadline.signal)
        [Symbol.asyncIterator]();

      const source = iterator;

      for (;;) {
        if (received && policy.idleMs !== undefined) {
          deadline.arm(policy.idleMs);
        }

        const result = await deadline.run(() => source.next());

        // Downstream backpressure must not spend the provider's idle allowance.
        deadline.stop();

        if (result.done) return;

        received = true;
        yield result.value;
      }
    } finally {
      deadline.dispose();

      // Abort the transport first. A stuck next()/return() must not delay errors.
      try {
        void Promise.resolve(iterator?.return?.()).catch(() => undefined);
      } catch {
        // Best-effort iterator cleanup must not replace the original outcome.
      }
    }
  },
});
