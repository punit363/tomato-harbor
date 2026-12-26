# Team blocked-topic policies

The gateway evaluates each authenticated team's configured literal phrases before PII redaction, routing, budget reservation or provider execution. Checking original text prevents a redaction marker from hiding a configured phrase. Input is inspected in memory and never modified by topic evaluation.

This implements task 3.12. It does not implement semantic intent classification, automatic translations, output moderation, JSON Schema repair or all M5 requirements. Local [JSON Schema output validation](output-schema-validation.md) is implemented separately.

## Admin API and revisioned settings

Administrator credentials protect:

- `GET /api/admin/teams/:teamId/guardrails/topics`
- `PUT /api/admin/teams/:teamId/guardrails/topics`

GET returns `teamId`, `revision`, `topics`, `updatedAt` and `inference_enforced: true`. Active teams without a saved policy return revision zero, an empty topic list and null update time. Empty policies allow requests to continue to the remaining controls; they do not disable PII protection, routing, limits or accounting.

```sh
curl -X PUT "$GATEWAY_URL/api/admin/teams/$TEAM_ID/guardrails/topics" \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H 'Content-Type: application/json' \
  --data '{
    "expectedRevision": 0,
    "topics": [
      {"id":"gambling","phrases":["gambling","sports betting","सट्टेबाजी"]}
    ]
  }'
```

PUT replaces the complete topic list atomically. Use the current revision as `expectedRevision`; zero creates the first row. A successful replacement increments the revision; stale concurrent updates return 409 `topics_revision_conflict`. Send an empty list with the current revision to clear restrictions while preserving revision continuity. Configuration stores the current revision rather than an immutable history of past policy definitions.

At most twenty unique topic IDs are permitted. IDs match `[a-z][a-z0-9_-]{0,63}`. Each topic requires 1–20 phrases, and the entire policy permits at most 100 phrases. Phrases are bounded to 160 UTF-16 units both before and after normalization and cannot normalize to empty text. Duplicate normalized phrases within a topic and duplicate IDs are rejected. IDs are labels only: naming a topic `gambling` does not add that word unless it appears in its phrase list.

Both HTTP and database-service boundaries validate the complete policy. Stored phrases use canonical normalized text. PUT rejects unknown fields, invalid IDs/revisions/configuration and query parameters with 400 `invalid_topic_policy`. Missing/inactive teams return 404 `topics_team_not_found`. Storage failure returns a fixed 503 `topics_unavailable`, without driver details. Team inference keys cannot administer policies. Responses use no-store after authentication.

## Matching semantics

Configured phrases and inspected text use the same NFKC Unicode normalization, lowercase conversion, a second NFKC pass and collapsed Unicode whitespace. The second normalization recomposes characters introduced by lowercasing, so repeated policy validation and request matching reach the same stable representation. Literal matching uses Unicode-aware boundaries including letters, numbers, combining marks and underscores. For example:

| Configured phrase | Input                                    | Result                 |
| ----------------- | ---------------------------------------- | ---------------------- |
| `sports betting`  | `SPORTS` + newline + `BETTING`           | Blocked                |
| `sports betting`  | Fullwidth `ＳＰＯＲＴＳ　ＢＥＴＴＩＮＧ` | Blocked                |
| `bet`             | `better`                                 | Allowed by this phrase |
| `gambling`        | `gambling_tools`                         | Allowed by this phrase |
| `सट्टेबाजी`       | `सट्टेबाजी के बारे में बताओ`             | Blocked                |
| `.*`              | Ordinary prose                           | Allowed by this phrase |

All phrase characters are escaped before the fixed boundary expression is built. Administrators provide literal strings, not executable regular expressions. Punctuation/hyphens are boundary separators; aliases that use different words or punctuation must be configured explicitly. Lowercase conversion is not complete Unicode case folding, and no language model, stemming, translation or synonym inference is used.

Any matching mention blocks, including quotations, negations, historical assistant text or harmless discussion. Paraphrases, deliberate zero-width insertion, alternative encodings outside decoded JSON and cross-field semantic reconstruction are not comprehensively detected. These are deliberate limits of a predictable literal policy, not a claim of robust intent classification.

## Inspected content and exclusions

The scanner inspects system/developer/user/assistant text, refusal text, function-call argument strings, tool-result text, tool descriptions and supported JSON Schema annotations (`description`, `title`, `$comment`, `examples`) including nested schema definitions/properties. It inspects every supplied message, not only the latest user message.

Adjacent text parts in the same content array are joined for matching, so splitting `gam` and `bling` cannot hide the word. Topic evaluation leaves the original parts and all input objects unchanged. Distinct messages or unrelated JSON values are not joined into an invented sentence.

Valid JSON objects, arrays and quoted strings are decoded and traversed, including data keys and scalar values. Reused bounded source inspection rejects duplicate decoded keys, including escaped equivalents, and lossy numeric tokens before traversal can discard information. This shares the PII guard's safety rule without transforming content. Malformed JSON-looking strings are scanned as literal text; arbitrary escaped/encoded content outside valid JSON is not decoded.

Protocol IDs, tool/function names, participant names, top-level user tracking metadata, opaque thought signatures, model/control fields and schema structural constraints are not conversational text and are not topic-scanned. Schema property names and enum/const/default/required values are also structural, not annotations. The topic checker never rewrites any of these fields. This scope is not an authorization boundary against a caller trying to encode instructions in every possible provider field. Existing billing-profile and PII controls still apply independently.

The existing supported text profile is checked before topic evaluation, rejecting unsupported extensions/images/audio rather than leaving unrecognized payloads unchecked. Safe signed history is not modified; PII redaction may separately reject signed messages that would require changes.

## Bounds and failure handling

Scanning permits at most 32 logical levels, 10,000 traversal operations and 2,097,152 inspected string units across a request. Normalized-text length multiplied by the number of configured phrases accumulates against an 8,388,608 comparison-work budget. JSON source-token checks share the traversal budget. The HTTP body cap remains 1 MiB. Limits fail closed rather than skipping fields or allowing the request.

| Inference result                      | HTTP/code                    | Execution                                                 |
| ------------------------------------- | ---------------------------- | --------------------------------------------------------- |
| Phrase matched                        | 403 `topic_blocked`          | No PII transformation, reservation or provider call       |
| Unsafe decoded JSON                   | 400 `topics_invalid_content` | No reservation/provider call                              |
| Scan budget exceeded                  | 400 `topics_scan_limit`      | No reservation/provider call                              |
| Missing/failed/corrupt policy storage | 503 `topics_unavailable`     | No fallback to an unrestricted policy                     |
| Allowed or empty policy               | Continue                     | Existing PII, routing, budgets and provider execution run |

Errors contain a fixed message, code and null parameter, without echoing a matched phrase, topic ID, input sentence or field path. Authentication/parser failures and RPM checks precede the guard; blocked requests still consume the existing RPM allowance and appear in request metrics. Actual inference usage/spend remains zero for requests blocked at this stage.

## Request flow and concurrency

1. Authentication, RPM and body validation establish the request and team. Cancellation listeners are installed before asynchronous policy lookup.
2. `enforceTopics` checks the supported profile, reads the active team's policy and validates the returned team/revision/configuration. Missing or failed storage fails closed even though a genuinely absent row means an empty policy.
3. `createTopicMatcher` compiles bounded literal expressions. `inspectTopicContent` visits only supported conversational fields and throws immediately on a match or unsafe/over-budget input.
4. Allowed requests pass their original text to the existing PII transformer. Only its sanitized copy reaches routing, candidate wrappers, reservations, retries and fallback. Topic rejection is never a provider failure that can trigger alternate execution.
5. A disconnect during lookup aborts admission; once lookup resolves, the request cannot proceed to routing or paid work. Terminal cancellation can truthfully show a pending topic decision rather than a fabricated storage failure.
6. Each request uses the policy revision it resolved. Admin changes affect subsequent admissions without restart, including conversation history; they do not retroactively cancel an already allowed in-flight request.

There is no policy cache or new service/dependency/runtime flag. Each inference request adds a PostgreSQL policy read. Transactions use the existing two-second acquisition allowance, five-second statement timeout and eight-second execution timeout. Writes lock the team row and compare revisions atomically; the lock is briefly shared with routing/accounting updates. Performance at production traffic levels has not been benchmarked for this feature.

## Trace metadata, migrations and rollout

Only terminal request events gain optional `topicsVersion: "literal-v1"`, `topicsRevision` and `topicsStatus` (`pending`, `allowed`, `blocked`, `rejected`, `unavailable`). Revision is omitted when unknown. Observations do not retain matched phrases, topic IDs, raw text, field paths or content hashes. Configured phrases exist only in administrator-managed policy configuration, not copied into trace observations. Trace search/timelines expose the new safe fields through existing APIs.

Apply generated migration `0011_team_topics` and hand-authored `0012_topic_invariants` before deployment. They add one team-owned current-policy row and bounded JSON/revision/trace checks. Full nested configuration validation remains at service boundaries, including reads. The trace allowlist replacement is transactional and preserves existing PII/routing constraints and old rows; it locks/scans trace storage under lock/statement limits.

Upgrade strict readers/consumers before enabling the new producer, and retain compatible readers/constraints for existing events during producer rollback. Old strict contracts reject unknown metadata keys. No team policy is backfilled or invented. Deployment and production migration are not performed by implementation verification.

## Verification

Matcher and HTTP regressions cover repeated normalization and original-input matching for Latin/Greek combining sequences. Matcher tests cover English/Hindi, fullwidth/case/whitespace normalization, word boundaries, regex metacharacters, JSON escapes and nested data, split parts, schema annotations, protocol exclusions, configuration bounds and scan limits. Isolated HTTP tests use fake policy/provider/budget dependencies for both teams and streaming modes, live policy updates, clearing/stale writes, unavailable/mismatched storage, pre-redaction matching, safe trace outcomes and client cancellation with zero subsequent provider/reservation work.

Independent PostgreSQL component checks cover normalized durable policy, two-client revision conflicts, inactive/missing teams, corrupt stored configuration and outcome-only trace constraints. Worker tests reject matched phrases and malformed metadata. Existing routing, PII, accounting and SDK checks remain active. No paid provider calls or cross-service end-to-end test is required or claimed.
