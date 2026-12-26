import type { ChatRequest } from "../providers/provider.types.js";
import { resolveCachePrompt } from "./cache-prompt.js";
import { publicFaqIntent } from "./public-faq.js";

export const negativeCacheReason = (text: string) => {
  if (text.length > 256) return "unreviewed" as const;

  const normalized = text.normalize("NFKC").toLowerCase();

  if (/\p{N}|\[(?:phone|email|aadhaar|pan)\]|@/u.test(normalized))
    return "identifier" as const;
  if (
    /\b(?:not|no|never|without|except|unless|cannot|can't|don't|doesn't|isn't)\b|नहीं|नही|मत/u.test(
      normalized,
    )
  )
    return "negation" as const;
  if (
    /\b(?:my|mine|your|our|their|customer|order|account|status|today|yesterday|tomorrow)\b/u.test(
      normalized,
    ) &&
    !/^what are the customer support hours\?$/.test(normalized.trim())
  )
    return "personal_or_mutable" as const;
  if (
    /^(?:please\s+)?(?:refund|cancel|issue|send|transfer|change|delete|approve)\b/u.test(
      normalized.trim(),
    )
  )
    return "action" as const;

  return undefined;
};

export const cacheAdmission = (
  request: ChatRequest,
  id?: string,
  version?: string,
) => {
  const prompt = resolveCachePrompt(request, id, version);

  if (
    !prompt ||
    request.tools !== undefined ||
    request.tool_choice !== undefined ||
    request.parallel_tool_calls !== undefined ||
    request.response_format !== undefined ||
    request.user !== undefined ||
    (request.n ?? 1) !== 1
  )
    return { allowed: false as const, reason: "unsupported_context" as const };

  const text = prompt.question.content as string;
  const reason = negativeCacheReason(text);
  const intent = publicFaqIntent(text);

  if (reason || !intent)
    return {
      allowed: false as const,
      reason: reason ?? ("unreviewed" as const),
    };

  return { allowed: true as const, prompt, intent, text };
};
