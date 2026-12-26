import type { FaqIntent } from "@tomato/contracts";

// Reviewed paraphrases only: intent is a second gate, never inferred from similarity.
const questions: Readonly<Record<string, FaqIntent>> = {
  "what is the refund policy?": "refund-policy",
  "what is tomato's refund policy?": "refund-policy",
  "what are tomato's general refund rules?": "refund-policy",
  "how long does a refund take?": "refund-timing",
  "how long do refunds take?": "refund-timing",
  "when are refunds usually processed?": "refund-timing",
  "what payment methods are accepted?": "payment-methods",
  "which payment methods does tomato accept?": "payment-methods",
  "what are the customer support hours?": "support-hours",
  "when is customer support generally available?": "support-hours",
};

export const publicFaqIntent = (text: string): FaqIntent | undefined =>
  Object.hasOwn(questions, text.trim().toLowerCase())
    ? questions[text.trim().toLowerCase()]
    : undefined;
