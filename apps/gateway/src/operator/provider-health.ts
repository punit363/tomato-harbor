import { circuitKey } from "../breaker/redis-circuit.store.js";
import type { LLMProvider } from "../providers/provider.types.js";
import type { RedisCommands } from "../redis/redis.types.js";

export const readProviderCircuits = (
  providers: readonly LLMProvider[],
  redis?: RedisCommands,
) =>
  Promise.all(
    providers.map(async (provider) => {
      try {
        if (!redis) throw new Error("Redis is unavailable");

        const raw = await redis.send("HGET", [circuitKey(provider), "state"]);
        const circuit =
          raw === null
            ? "unobserved"
            : raw === "open" || raw === "half_open" || raw === "closed"
              ? raw
              : "unknown";

        return { provider: provider.name, model: provider.model, circuit };
      } catch {
        return {
          provider: provider.name,
          model: provider.model,
          circuit: "unknown",
        };
      }
    }),
  );
