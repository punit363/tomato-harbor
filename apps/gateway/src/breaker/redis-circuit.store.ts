import { randomUUID, createHash } from "node:crypto";
import { circuitScript } from "./breaker-scripts.js";
import type { CircuitStore } from "./breaker.types.js";
import type { LLMProvider } from "../providers/provider.types.js";

export interface RedisCommands {
  send: (command: string, args: string[]) => Promise<unknown>;
}

export const circuitKey = (
  provider: Pick<LLMProvider, "name" | "model">,
): string =>
  `tomato:breaker:${provider.name}:${createHash("sha256").update(provider.model).digest("hex")}`;

export const createRedisCircuitStore = (
  redis: RedisCommands,
  timing = { cooldownMs: 30_000, leaseMs: 60_000, threshold: 3 },
): CircuitStore => {
  const execute = (
    key: string,
    action: string,
    epoch = "",
    probe = "",
    outcome = "",
  ) =>
    redis.send("EVAL", [
      circuitScript,
      "1",
      key,
      action,
      randomUUID(),
      epoch,
      probe,
      outcome,
      String(timing.cooldownMs),
      String(timing.leaseMs),
      String(timing.threshold),
    ]);

  return {
    acquire: async (key) => {
      const result = await execute(key, "acquire");

      if (
        !Array.isArray(result) ||
        (result.length !== 0 && result.length !== 2)
      ) {
        throw new Error("Invalid circuit storage response");
      }

      if (result.length === 0) return undefined;

      if (
        typeof result[0] !== "string" ||
        !result[0] ||
        typeof result[1] !== "string"
      ) {
        throw new Error("Invalid circuit permit");
      }

      return { epoch: result[0], probe: result[1] };
    },
    settle: async (key, permit, outcome) => {
      await execute(key, "settle", permit.epoch, permit.probe, outcome);
    },
  };
};
