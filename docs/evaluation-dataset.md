# Refund evaluation dataset v1

Task 4.04 supplies 24 synthetic cases in `packages/contracts/src/evaluations/refund.v1.json`. The shared contracts package exports strict schemas, `getRefundEvaluationDataset`, `evaluationVariables`, `refundEvaluationPrompt` and the output JSON Schema. No new workspace, database seed or provider call is required.

The dataset has a stable ID (`refund-resolution`), version 1, explicit policy version, unique case IDs and a SHA-256 content fingerprint over validated policy/cases. Every read returns fresh parsed objects; the runner must pin and verify the fingerprint. Changing benchmark semantics requires a new dataset version. The bundled policy is fictional contest data, not an external company's refund policy.

Each case includes language/category, synthetic customer issue, authoritative order facts, expected structured decision and expected tool recommendations. Money is integer paise. No real customer identifiers are included. Coverage includes missing/wrong items, early/late cancellation, duplicate refunds, pending/foreign orders, missing details, invalid amounts, food safety, duplicate charges, non-delivery, changed mind, prompt injection, Hindi and Hinglish. Exactly 24 hours is eligible; later reports are denied unless an earlier policy rule applies.

The policy text states rule precedence explicitly. Existing refunds take precedence over requests to refund again, ownership is checked first, and manual-review scenarios never authorize automatic refunds. `approve` means eligibility recommendation only. Dataset cases never recommend directly executing `issue_refund` without the later agent's confirmation and authorization workflow.

For a prompt version declaring exactly `issue`, `order_context` and `refund_policy`, `evaluationVariables` builds model inputs. It deliberately excludes expected decisions, expected tools and case labels. The order context contains supplied complaint classification as well as order facts: this benchmark evaluates policy application, not an independent intent-classification system. Expected outcomes remain available separately for later scoring; the runner must not feed them into generation.

Task 4.05 consumes the dataset with pinned prompt/model versions. Actual comparison execution, deterministic accuracy scoring and comparison UI are tasks 4.06–4.08. This slice adds schema, fingerprint, uniqueness, coverage, amount, boundary and answer-separation regression checks; it does not claim measured model accuracy.
