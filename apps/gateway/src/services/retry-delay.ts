import { setTimeout } from "node:timers/promises";
import { ProviderError } from "../providers/provider-error.js";

export const retryDelay = (
  error: unknown,
  retryIndex: number,
  random: () => number = Math.random,
): number | undefined => {
  if (
    !(error instanceof ProviderError) ||
    !error.retryable ||
    retryIndex >= 1
  ) {
    return undefined;
  }

  const retryAfter = error.retryAfterMs;

  if (
    retryAfter !== undefined &&
    (!Number.isFinite(retryAfter) || retryAfter < 0 || retryAfter > 2000)
  ) {
    return undefined;
  }

  const base = 200 * 2 ** retryIndex;
  const jitter = Math.min(1, Math.max(0, random()));

  return Math.max(base + Math.floor(base * jitter), retryAfter ?? 0);
};

export const waitForRetry = async (
  delayMs: number,
  signal?: AbortSignal,
): Promise<void> => {
  await setTimeout(delayMs, undefined, { signal });
};
