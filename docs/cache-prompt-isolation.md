# Team and prompt cache isolation

Task 3.06 makes prompt namespaces explicit and preserves actual instruction context in both cache paths. It builds on the existing authenticated team scope and revisioned cache settings. No database migration, dependency, service or workspace is added.

## Prompt references and eligible instructions

Applications can supply a paired reference:

```http
X-Tomato-Prompt-Id: public-support
X-Tomato-Prompt-Version: 1
```

IDs use 1–64 lowercase ASCII letters/digits/underscores/hyphens and start with a letter. Versions are canonical positive decimal integers from 1 to 2147483647 (no leading zeros). Both headers must be present together. Missing halves, duplicate/comma-separated labels, whitespace/invalid characters or invalid versions bypass caching without changing ordinary inference behavior.

These are caller-supplied **isolation labels**. They do not authenticate a team, authorize a request, resolve a prompt-registry record or prove that a version exists. A malicious label cannot enable arbitrary instructions. The later prompt registry must supply authoritative server-resolved prompt/version context rather than treating labels as registry authorization.

The existing single-user public FAQ catalog remains cacheable without labels. Valid labels optionally partition those plain requests too. Instruction-bearing caching requires a valid label pair, one final eligible plain user question and exactly one preceding `system` or `developer` message equal to one of these reviewed code-catalog strings:

- `You are Tomato's public FAQ assistant. Answer concisely.`
- `You are Tomato's public FAQ assistant. Explain answers in simple language.`

Instruction bytes must match exactly. Arbitrary/private/PII instructions, multiple instruction messages, conversations, named/extended messages, tools, structured requests and streams still bypass. Existing topic/PII checks run before cache admission. This deliberately narrow exception is not generalized prompt eligibility or a substitute for task 3.07.

## Identity and request flow

1. Authentication provides the team ID. No client `X-Tomato-Team-Id` or prompt label overrides it. Current key revocation/RPM, topic and routing checks remain mandatory.
2. `resolveCachePrompt` validates the labels and message shape. For cache eligibility only, the final user question is checked against the existing public FAQ catalog. The actual provider request is left unchanged, including instruction role/content.
3. `CachePromptContext` contains a format version, optional paired reference and hash of ordered instruction role/content. Both prompt ID/version and actual instruction bytes are included in exact identity alongside the complete sanitized request, team, models/options, policies, pricing and cache-settings revision.
4. `createCacheKeys` removes only the final user question for semantic identity, retaining all instruction messages in both original and effective generation requests. It also includes prompt reference/hash and a new semantic context version. Removing all messages would allow incompatible prompts to collide; this is explicitly prevented.
5. Identical compatible requests can reuse exact answers. Reviewed paraphrases can reuse semantic answers only within the same team, reference, instruction role/content and existing configuration/intent/expiry/threshold scope.
6. For example, changing the instruction from concise to simple-language while keeping `public-support/1` creates a different identity. Correctly bumping to version 2 also creates a different identity. A version label reused accidentally cannot conceal the real instruction change. Switching `system` to `developer` is isolated too.

Compatible API keys within one team may share these public answers; different teams cannot. Invalid or omitted prompt labels on instruction-bearing input never fall back to an unversioned cache. Provider payloads are not rewritten to force cache eligibility, and no registry lookup is fabricated.

## Persistence, rollout and verification

Only fingerprints enter Redis keys and semantic context hashes. Raw prompt reference labels and instructions are not added to stored cache metadata or traces. Existing public answer storage remains unchanged. The revised identity deliberately makes old namespace entries unreachable; they retain their original expiry and are cleaned up normally. No data is migrated or lifetime extended.

Gateway component tests use synthetic embeddings/fake providers to exercise compatible exact/semantic hits, changed ID/version/content/role, spoofed team headers, cross-team misses, compatible same-team keys, revocation, malformed labels and unsafe instructions. Existing SQL scoping tests still enforce team/profile/context filtering before ranking; this task changes gateway context construction, not that database contract. Full-system E2E tests, live-provider calibration and deployment are not claimed.

Prompt registry creation/versioning/promotion is still later work. Broader public prompt eligibility, entity/negation rules, metrics and admin UI also remain separate tasks. Current TTL/threshold settings and embedding-quota/accounting limitations continue to apply.

Task 3.07 centralizes both cache paths in `cache-admission.ts`. Deny gates reject numeric/identifier-bearing, negated, personal/mutable, action and unreviewed questions before intent admission. The catalog remains the final allowlist: these deny rules are defense in depth, not a general language classifier. Semantic admission independently checks text/intent before embedding. No raw input is included in finite denial reasons. The semantic context version changes so older entries cannot bypass the new policy.
