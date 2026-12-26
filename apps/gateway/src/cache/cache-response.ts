import { randomUUID } from "node:crypto";
import type { ChatCompletion } from "openai/resources/chat/completions";
import type { CachedText } from "./exact-cache.types.js";

export const completionFromCache = (value: CachedText): ChatCompletion => ({
  id: `chatcmpl-cache-${randomUUID()}`,
  object: "chat.completion",
  created: Math.floor(Date.now() / 1000),
  model: value.model,
  choices: [
    {
      index: 0,
      message: { role: "assistant", content: value.content, refusal: null },
      finish_reason: "stop",
      logprobs: null,
    },
  ],
  // Counts describe this invocation: no provider tokens were consumed on a hit.
  usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
});
