import { publicFaqInstructions } from "../src/cache/cache-prompt.js";
import { faq } from "./exact-cache.fixtures.js";

export const promptHeaders = {
  "x-tomato-prompt-id": "public-support",
  "x-tomato-prompt-version": "1",
};

export const prompted = (
  question = faq.messages[0]!.content,
  instructions = publicFaqInstructions[0]!,
  role: "system" | "developer" = "system",
) => ({
  model: "auto",
  messages: [
    { role, content: instructions },
    { role: "user" as const, content: question },
  ],
});
