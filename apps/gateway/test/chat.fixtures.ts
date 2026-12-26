import type {
  ChatCompletion,
  ChatCompletionChunk,
} from "openai/resources/chat/completions";
import type { IdentityStore } from "@tomato/database";
import type { LLMProvider } from "../src/providers/provider.types.js";
import { generateKey } from "../src/services/api-keys.service.js";
import type { RateLimitStore } from "../src/rate-limits/rate-limit.types.js";
import type { CircuitStore } from "../src/breaker/breaker.types.js";
import { buildApp } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { createHttpClient } from "./http.js";

export const chatInput = {
  model: "auto",
  messages: [{ role: "user", content: "Hello" }],
};
export const completion: ChatCompletion = {
  id: "chat-fixture",
  object: "chat.completion",
  created: 1,
  model: "openai-model",
  choices: [
    {
      index: 0,
      message: { role: "assistant", content: "Hello", refusal: null },
      finish_reason: "stop",
      logprobs: null,
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
};

export const chunk: ChatCompletionChunk = {
  id: "chat-fixture",
  object: "chat.completion.chunk",
  created: 1,
  model: "openai-model",
  choices: [
    {
      index: 0,
      delta: { role: "assistant", content: "Hello" },
      finish_reason: null,
    },
  ],
};

export const fakeProvider = (
  overrides: Partial<LLMProvider> = {},
): LLMProvider => ({
  name: "openai",
  model: "openai-model",
  complete: async () => completion,
  // A generator is needed to model an incremental provider source.
  stream: async function* () {
    yield chunk;
    yield {
      ...chunk,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    };
    yield { ...chunk, choices: [], usage: completion.usage };
  },
  ...overrides,
});

export const chatFixture = (
  providers: readonly LLMProvider[] = [fakeProvider()],
  enableEvaluationHooks = false,
  circuits: CircuitStore = {
    acquire: async () => ({ epoch: "fixture", probe: "" }),
    settle: async () => undefined,
  },
  rateLimits: RateLimitStore = {
    consume: async () => ({ allowed: true, retryAfterMs: 0 }),
  },
  rpm: number | null = 60,
) => {
  const key = generateKey();
  const unused = async (): Promise<never> => {
    throw new Error("Unexpected identity operation");
  };
  const store: IdentityStore = {
    authenticate: async (digest) =>
      digest === key.digest
        ? { teamId: "team-fixture", keyId: "key-fixture", rpm }
        : undefined,
    createTeam: unused,
    issueKey: unused,
    revokeKey: unused,
    rotateKey: unused,
  };
  const client = createHttpClient(
    buildApp(
      readConfig({
        LOG_LEVEL: "silent",
        ENABLE_EVAL_HOOKS: String(enableEvaluationHooks),
      }),
      store,
      providers,
      circuits,
      rateLimits,
    ),
  );

  return {
    client,
    key: key.apiKey,
    headers: { authorization: `Bearer ${key.apiKey}` },
  };
};
