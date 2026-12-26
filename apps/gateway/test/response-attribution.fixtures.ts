import { createHash } from "node:crypto";
import type { TraceEvent } from "@tomato/contracts";
import type { LLMProvider } from "../src/providers/provider.types.js";
import type { CircuitStore } from "../src/breaker/breaker.types.js";
import {
  chatFixture,
  chatInput,
  chunk,
  completion,
  fakeProvider,
} from "./chat.fixtures.js";
import {
  liveBudgetStore,
  syntheticBudgetConfig,
} from "./live-budget.fixtures.js";
import { ProviderError } from "../src/providers/provider-error.js";

export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const failingProvider = (name: "openai" | "gemini" = "openai") =>
  fakeProvider({
    name,
    model: `${name}-model`,
    complete: async () => {
      throw new ProviderError("provider_unavailable", true, 503);
    },
    stream: async function* () {
      yield* [];

      throw new ProviderError("provider_unavailable", true, 503);
    },
  });
export const answeringProvider = (name: "openai" | "gemini") =>
  fakeProvider({
    name,
    model: `${name}-model`,
    complete: async () => ({
      ...completion,
      model: `${name}-reported-version`,
    }),
    stream: async function* () {
      yield { ...chunk, model: `${name}-reported-version` };
      yield {
        ...chunk,
        model: `${name}-reported-version`,
        choices: [],
        usage: completion.usage,
      };
    },
  });
export const attributionFixture = (
  providers: readonly LLMProvider[],
  options: {
    chaos?: boolean;
    circuits?: CircuitStore;
    tokenLimit?: bigint;
  } = {},
) => {
  const events: TraceEvent[] = [];
  const budgets = liveBudgetStore(options.tokenLimit ?? null);
  const f = chatFixture(
    providers,
    options.chaos ?? false,
    options.circuits,
    undefined,
    60,
    budgets.store,
    syntheticBudgetConfig(providers),
    { emit: (event) => events.push(event) },
  );

  const send = (
    payload: unknown = chatInput,
    headers: Record<string, string> = {},
  ) =>
    f.client.request({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { ...f.headers, ...headers },
      payload,
    });

  return { ...f, events, budgets, send };
};
