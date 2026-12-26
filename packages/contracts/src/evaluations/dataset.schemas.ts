import { z } from "zod";

export const evaluationDecisions = [
  "approve",
  "deny",
  "request_info",
  "escalate",
  "already_refunded",
] as const;
export const evaluationReasons = [
  "missing_order",
  "ownership_mismatch",
  "duplicate_refund",
  "manual_review",
  "cancelled_before_dispatch",
  "order_in_progress",
  "missing_report_age",
  "outside_window",
  "wrong_item",
  "missing_item_value",
  "invalid_amount",
  "missing_item",
  "policy_excludes",
  "unclear_issue",
] as const;
export const evaluationTools = [
  "get_order",
  "get_refund_policy",
  "check_refund_eligibility",
  "issue_refund",
  "get_refund_status",
  "escalate_to_human",
] as const;

export const evaluationPredictionSchema = z.strictObject({
  decision: z.enum(evaluationDecisions),
  refundPaise: z.number().int().min(0).max(100_000_000),
  reasonCode: z.enum(evaluationReasons),
  nextTool: z.enum(evaluationTools),
});

export const evaluationCaseSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/),
  category: z.string().min(1).max(40),
  language: z.enum(["en", "hi", "hinglish"]),
  issue: z.string().min(1).max(2048),
  facts: z.strictObject({
    order: z
      .strictObject({
        owned: z.boolean(),
        status: z.enum(["pending", "delivered", "cancelled"]),
        cancelledBeforeDispatch: z.boolean(),
        totalPaise: z.number().int().positive().max(100_000_000),
        refundExists: z.boolean(),
      })
      .nullable(),
    issueType: z.enum([
      "missing_item",
      "wrong_item",
      "food_safety",
      "duplicate_charge",
      "not_received",
      "changed_mind",
      "other",
    ]),
    reportAgeHours: z.number().int().min(0).max(8760).nullable(),
    missingItemPaise: z
      .number()
      .int()
      .min(-100_000_000)
      .max(100_000_000)
      .nullable(),
  }),
  expected: evaluationPredictionSchema,
  expectedTools: z.array(z.enum(evaluationTools)).min(1).max(6),
});

export const evaluationDatasetSchema = z
  .strictObject({
    id: z.literal("refund-resolution"),
    version: z.literal(1),
    policyVersion: z.literal("refund-policy-v1"),
    policy: z.string().min(1).max(8192),
    cases: z.array(evaluationCaseSchema).min(20).max(50),
  })
  .refine(
    (value) =>
      new Set(value.cases.map((entry) => entry.id)).size === value.cases.length,
    "Duplicate case IDs",
  );

export type EvaluationCase = z.infer<typeof evaluationCaseSchema>;
export type EvaluationPrediction = z.infer<typeof evaluationPredictionSchema>;

export const evaluationOutputJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    decision: { type: "string", enum: [...evaluationDecisions] },
    refundPaise: { type: "integer", minimum: 0, maximum: 100_000_000 },
    reasonCode: { type: "string", enum: [...evaluationReasons] },
    nextTool: { type: "string", enum: [...evaluationTools] },
  },
  required: ["decision", "refundPaise", "reasonCode", "nextTool"],
};
