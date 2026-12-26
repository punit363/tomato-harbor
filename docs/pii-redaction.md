# Input PII redaction

The gateway applies deterministic pattern redaction to supported text requests after [team topic evaluation](blocked-topics.md) and before routing or provider execution. One sanitized request copy feeds all candidate selection, budget preflight, retries and fallback. The original input is not mutated, and no replacement-to-original lookup map is retained.

This is the PII portion of M5 plus Hindi/mixed-digit support, not completed guardrails. Team blocked-topic enforcement is now connected separately. JSON Schema output validation is connected separately. One guarded automatic repair attempt is connected separately. Caching and the dashboard remain separate work.

## Supported patterns

| Category     | Matching scope                                                                                                                                   | Marker      |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| Email        | Common ASCII DNS-style addresses; local part up to 64 characters, conventional domain labels, plus addressing                                    | `[EMAIL]`   |
| Phone        | Ten-digit numbers, optional `0`/`91` prefix, supported spaces/tabs/hyphens/dots/parentheses; explicit `+` country-coded numbers with 7–15 digits | `[PHONE]`   |
| Aadhaar-like | Twelve digits, contiguous or in three four-digit groups separated by spaces/hyphens                                                              | `[AADHAAR]` |
| PAN-like     | Five ASCII letters, four digits, one letter, case insensitive                                                                                    | `[PAN]`     |

These are pattern categories, not checks of issuance, identity, country allocation or government validity. Aadhaar-like matches do not require a valid checksum. Ambiguous numeric IDs can match: a bare ten-digit order number is indistinguishable from a phone number, and an unprefixed twelve-digit number can look like Aadhaar. Short order IDs such as `193`, ordinary short amounts, ISO timestamps and identifiers embedded in alphanumeric/underscore tokens are preserved by the tested patterns. A positive match does not establish that the value is personal information.

Devanagari digits are converted only in a matching view. The transformation preserves UTF-16 offsets, including surrounding emoji, and replacements apply to the original text. Nonmatching Hindi text and original digit formatting remain unchanged. Mixed ASCII/Devanagari numbers, `+९१` prefixes and PAN-like values with Devanagari digits are supported. Hindi/Hinglish words do not require translation or an LLM call.

Detectors collect spans before replacement. Overlapping spans are merged, with specific classifications taking precedence: email, PAN, explicit international phone, Aadhaar-like and local phone. This removes an email as one identifier even when its local part resembles a phone or PAN. Counts describe transformed spans/parsed values, not every overlapping detector match. Markers are idempotent; a second redaction pass adds no new counts.

## Request fields and protocol preservation

Redaction covers:

- System/developer/user/assistant message text and refusal text.
- Function-call argument strings and tool-result text, including supported structured JSON.
- Top-level `user` metadata.
- Tool descriptions and JSON Schema annotations (`title`, `description`, `$comment`, `examples`), including nested schema definitions/properties.

The existing text-billing profile first rejects unsupported message extensions, images/audio and other unpriced shapes. This prevents an unchecked field from bypassing redaction. Supported text arrays are inspected as combined text, so splitting `98765` and `43210` into adjacent parts cannot bypass matching. Unchanged arrays retain their structure; an array requiring redaction becomes one sanitized text part. The transformer does not concatenate separate messages or infer identifiers from unrelated fields.

Roles, tool names, tool-call IDs, participant names, tool-choice controls, stop sequences, opaque provider extensions and schema constraints/structural identifiers are protected. Safe values are copied unchanged. If supported PII is detected there, the request is rejected instead of modifying protocol semantics. Schema `enum`, `const`, `default`, required-property names and similar structural values are not rewritten. An annotation can change while its validation constraints remain intact.

Gemini thought signatures and their placement are preserved. [Google documents that function-call parts carrying signatures must be returned intact](https://docs.cloud.google.com/gemini/platform/models/capabilities/thinking/thought-signatures). If redaction would change an assistant message containing a signature, the gateway rejects it. Applications should keep PII out of model history before signed calls are generated. The gateway does not decrypt, decode or interpret opaque signatures; preserving safe bytes does not establish that encoded payloads contain no sensitive information.

## JSON content and resource bounds

Text that parses as a JSON object, array or quoted string is traversed after decoding. This catches values such as `"test\\u0040example.com"` and nested numeric phone/Aadhaar-like values. Redacted integer identifiers become string markers; this intentionally changes their data type and applications must handle missing/redacted identifiers appropriately. Short numeric order IDs remain numbers.

When redaction occurs, JSON is serialized again and whitespace/key order can change. Safe JSON text is returned byte-for-byte. Nested keys can also be redacted; if two keys would become the same marker, the request is rejected rather than silently overwriting data. Prototype-sensitive keys are copied as own data properties, without changing object prototypes. A bounded source-token inspection rejects duplicate decoded keys before information is discarded, including escaped key/value cases. It also compares exact decimal source tokens with their native-number round trip and rejects lossy values, overflow/underflow and negative-zero loss rather than rounding unrelated IDs. Numeric tokens longer than 1,024 characters or exponents longer than six digits exceed the resource budget. Applications should use string-valued record IDs when they exceed JavaScript’s exact-integer range. Transformed JSON is checked again for remaining supported patterns. Sensitive fractional/unsafe numeric values that cannot be safely replaced are rejected.

Traversal is bounded to 32 logical levels, 10,000 visited traversal operations and 2,097,152 scanned string units across the request. Each detector scan also rejects more than 10,000 candidate spans before sorting/replacement. Embedded JSON and schema maps consume the same request-local budget. The HTTP body limit remains 1 MiB. Exceeding these limits rejects the request; the gateway never bypasses the guardrail to recover. Detection expressions have bounded identifier lengths and use boundary checks to avoid quadratic rescanning of long nonmatching runs. No production latency target is claimed without measurement.

Malformed JSON-looking text is scanned as plain text. Arbitrary escape encodings outside valid JSON, base64, percent encoding, spelled-out numbers, inserted zero-width characters, internationalized/quoted mailbox forms and semantic reconstruction are not comprehensively detected. This is not complete DLP, anonymization, secret detection or a proof that every sensitive value was removed.

## Execution and error handling

1. Existing authentication, RPM enforcement and request validation run first. Client cancellation is observed before redaction/routing admission.
2. `redactRequest` checks the supported profile and builds a new request using the text and structured-content transformers.
3. `redactForInference` attaches only version/status/count metadata to the request trace context. Routing and provider execution receive the sanitized copy.
4. Existing verified token ceilings/output caps still reserve capacity. Provider-reported usage settles normally; the redactor neither invents usage nor refunds failed attempts.
5. Every retry and alternate sees sanitized input. Raw request bodies, authorization headers, provider error bodies and matched values are still excluded from logs/traces.

Failures return the standard error envelope with a fixed message and no matched value/path:

| Code                        | Status | Meaning                                                             |
| --------------------------- | ------ | ------------------------------------------------------------------- |
| `pii_protected_field`       | 400    | A protocol/constraint/signed-history field cannot be safely changed |
| `pii_unsafe_structure`      | 400    | Collision, ambiguous source JSON or unsafe numeric transformation   |
| `pii_redaction_limit`       | 400    | Bounded traversal budget exceeded                                   |
| `pii_redaction_unavailable` | 503    | Unexpected transformation failure; execution fails closed           |

Unsupported billing-profile failures retain their existing 400 contract. Authentication/parser failures precede redaction and carry no invented guardrail result. Redaction rejection occurs before a reservation or provider call.

## Trace metadata and rollout

Only terminal request events gain optional `piiVersion: "patterns-v1"`, `piiStatus: "clean" | "redacted" | "rejected"` and category counts:

```json
{ "redactions": { "email": 1, "phone": 1, "aadhaar": 0, "pan": 0 } }
```

Counts are recorded once per sanitized request, not multiplied by retries/fallback. They reflect transformation, not proof a request reached a provider. Rejected partial traversals omit counts rather than claiming zero. No prompt, original match, reversible mapping, raw field path or customer value is added. Existing trace search/timeline APIs expose the optional metadata; traffic and ledger-based spend definitions remain unchanged.

Apply hand-authored migration `0010_pii_trace_metadata` before producing these fields. It atomically extends the metadata allowlist and adds a bounded count/status/version constraint without changing columns or deleting data. A failed replacement rolls back to the old constraint. It locks/scans the trace table under existing lock/statement limits. Upgrade strict readers/consumers before the producer; retain compatible readers and expanded constraints for queued/persisted events during a producer rollback. Old events remain valid.

There is no new service, dependency, runtime flag or per-team opt-out. The guard is always applied on the live chat path. It protects provider-bound input; model-generated output is not post-redacted by this feature. Output guardrails require a separate design, particularly for streaming.

Future prompt rendering must occur before this stage. Future embeddings/caches must consume the sanitized request and bypass personalized/redacted requests; replacing different customers' identifiers with the same marker must never make their answers shareable. These future integrations are not claimed implemented.

## Verification

Unit tests cover supported formats, negatives/ambiguity, overlapping spans, Hindi/mixed digits, emoji offsets, idempotence, large nonmatching runs, nested JSON/escapes/numeric values, split text parts, safe signatures, protected-field rejection, collisions, duplicate-key leaks, depth/size limits and prototype safety. Existing tool/schema passthrough tests remain active.

Isolated gateway tests inspect all retry/fallback inputs and official OpenAI/Gemini SDK transport bodies using fake transports, including streaming, tool-result continuation, accounting and concurrent request counts. No real provider endpoint is called. Independent worker/PostgreSQL component tests verify strict count-only metadata, replay, legacy coexistence and rejection of raw/malformed records. These checks do not constitute cross-service E2E verification or a production performance benchmark.
