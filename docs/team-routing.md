# Team policies and provider selection

The gateway now resolves a durable routing policy for the authenticated team before choosing an inference provider. Each team can have a default and up to twenty named-route overrides. Existing retries, circuit checks, timeouts, budgets, cancellation and provider attribution still execute around the selected candidates.

## Manage a team's configuration

Administrator authentication protects both endpoints:

- `GET /api/admin/teams/:teamId/routing`
- `PUT /api/admin/teams/:teamId/routing`

A team with no saved configuration returns revision `0`, `config: null` and `updatedAt: null`. Its effective behavior remains configured provider priority, with explicit supported models preferred. `inference_enforced: true` means live chat consults policy storage; it does not assert that provider credentials, pricing or the entire platform are ready.

PUT replaces the entire default and route list atomically. Use the GET response's revision as `expectedRevision`; zero creates the first configuration. A successful update increments the revision. Stale concurrent edits return 409 `routing_revision_conflict`, and the caller must reread before deciding how to combine changes.

```sh
curl -X PUT "$GATEWAY_URL/api/admin/teams/$TEAM_ID/routing" \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H 'Content-Type: application/json' \
  --data '{
    "expectedRevision": 0,
    "config": {
      "schemaVersion": 1,
      "defaultPolicy": {
        "strategy": "cheapest",
        "candidates": [
          {"provider": "openai", "model": "YOUR_CONFIGURED_OPENAI_MODEL"},
          {"provider": "gemini", "model": "YOUR_CONFIGURED_GEMINI_MODEL"}
        ]
      },
      "routes": [{
        "name": "refunds",
        "policy": {
          "strategy": "quality",
          "candidates": [
            {"provider": "openai", "model": "YOUR_CONFIGURED_OPENAI_MODEL", "qualityScore": 0.8},
            {"provider": "gemini", "model": "YOUR_CONFIGURED_GEMINI_MODEL", "qualityScore": 0.9}
          ]
        }
      }]
    }
  }'
```

The model values must exactly match the running gateway's configured provider/model pairs. The scores above are illustrative operator inputs, not measured model results. Quality scores range from zero to one and are required for every candidate when strategy is `quality`. They are pinned to that configured model ID, not inferred from provider names.

All objects are strict: unknown fields are rejected. Each policy requires at least one candidate, permits at most ten and forbids multiple candidates for the same provider because the existing fallback chain executes each provider once. Only the two existing provider names are supported. Model IDs are bounded to 256 characters. Configured candidate order resolves ties. Route names must match `[a-z][a-z0-9_-]{0,63}`, must be unique, and cannot be `default` (omit the route header to select the default).

GET/PUT return `Cache-Control: no-store`. Invalid IDs/configurations/query parameters return 400; unknown configured model pairs return 400 `routing_unknown_model`; missing or inactive teams return 404 `routing_team_not_found`; missing/failed storage returns sanitized 503 `routing_unavailable`. Team inference keys cannot administer policies.

## Use a named route

```typescript
const result = await client.chat.completions.create(
  {
    model: "auto",
    messages: [{ role: "user", content: "What is the refund policy?" }],
  },
  { headers: { "X-Tomato-Route": "refunds" } },
);
```

No header uses the team default. A valid but unconfigured named route returns 400 `routing_route_not_found`; an invalid label returns 400 `invalid_routing_route`. A typo cannot silently select another policy. Request body/headers cannot choose another team; identity comes exclusively from the authenticated key. Route selection is available to applications holding a team's inference key, so overrides are not an authorization boundary among applications sharing that key.

## Selection rules

| Strategy   | Ranking                                              | Missing-data behavior                                                                                                                              |
| ---------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `priority` | Candidate order                                      | No invented ranking                                                                                                                                |
| `cheapest` | Lowest exact nanorupee quote for the bounded request | Candidates without supported billing configuration/caps are ineligible                                                                             |
| `fastest`  | Lowest recent median first-parsed-chunk latency      | If any eligible candidate has fewer than three samples, missing/invalid measurements, or the telemetry query fails, use configured candidate order |
| `quality`  | Highest explicitly supplied score                    | Missing scores make the configuration invalid                                                                                                      |

An explicit supported model is preferred within the policy's eligible candidate set, followed by other allowed candidates in ranked order. A known configured model excluded by policy returns 400 `routing_model_not_allowed`. If the same model name exists at both providers, the first matching allowed candidate wins. `auto` and any unknown model use policy ranking. An unavailable/stale policy candidate is omitted rather than replaced by an unlisted model. No eligible candidates produces a controlled error; there is no escape to all configured providers.

Configured policies preflight each candidate through the existing text-billing profile, verified input ceiling and output cap checks. This filters candidates that cannot support the request. An explicit model that fails those checks returns its existing billing/profile error instead of silently changing models before execution. Actual team allowance and RPM checks remain authoritative; ranking neither reserves funds nor makes provider calls. Insufficient team budget remains terminal rather than becoming a reason to bypass financial controls.

Cheapest compares the same conservative bounds used for reservations: uncached verified maximum input tokens and the request's output cap (or the existing bounded default). It uses existing versioned pricing and BigInt quotes, not floating-point price comparisons or a new tokenizer. Different model ceilings can change the ranking. The quote is not a prediction of actual token usage, final cost or answer quality; actual usage still settles from provider counts. Ties retain candidate order.

Fastest reads persisted metadata for the same provider and configured model hash over the previous fifteen minutes, using database time. Latest events are deduplicated by attempt ID, unsuccessful/no-first-chunk observations are excluded, and at most the newest 1,000 qualifying observations across requested targets contribute. At least three valid samples per eligible candidate are required. Observations pool teams because the gateway shares upstream provider credentials; no customer content is read or returned. First-chunk timing includes admission and time to the first parsed upstream event, which may be hidden usage; it is a proxy for responsiveness, not a precise first-visible-token measurement. Non-stream completions do not supply that metric. Trace lag/drop and workload mix can affect results. Budget/query timeouts remain bounded, and no performance improvement is claimed without a benchmark.

Quality selection uses operator-configured scores only. No evaluation runs or measured accuracy are fabricated. Future eval promotion can populate explicit scores with separate provenance/workflow work. This implementation does not claim automatic eval-based quality ranking.

## Request flow and resilience

1. Existing authentication and per-key RPM checks run, then the chat body and optional route label are validated. Cancellation listeners are installed before awaiting policy/latency reads; a disconnect prevents subsequent admission or provider execution.
2. `resolveRouting` reads the active team's policy snapshot. Storage failure fails closed with 503; it never silently reverts to unrestricted priority. There is no local configuration cache, so a successful policy update applies to subsequent requests without a restart.
3. `rankProviders` intersects allowed candidates with the running registry, checks billing capability, orders the eligible candidates and applies an allowed explicit-model preference.
4. Attribution captures this ranked preference and policy revision before chaos exclusion. The chaos hook can only remove candidates. Circuit admission checks occur before each provider execution; open circuits are handled by existing retryable fallback without calling that provider.
5. Existing wrappers enforce budget reservations, retries, deadlines and usage settlement. Fallback can only visit the ranked policy list. It cannot switch after an upstream chunk or add providers outside the allowlist.
6. The response reports actual source as before, plus `X-Tomato-Routing-Strategy`, `X-Tomato-Routing-Revision` and `X-Tomato-Routing-Basis`. Basis is one of `explicit_model`, `configured_priority`, `price_quote`, `observed_latency`, `operator_quality`, or `insufficient_observations`. Headers appear only when provider output is committed.
7. Sanitized request/attempt/budget traces include strategy, revision, basis and a SHA-256 route-name hash. Raw route labels and policy model strings are not added to traces. A request keeps its resolved snapshot while later admin updates affect future requests.

For example, a cheapest policy can prefer Gemini; if Gemini fails, OpenAI can answer when it is also allowed. Attribution retains Gemini as the preferred provider and OpenAI as the actual provider, while the trace explains the `cheapest`/`price_quote` decision. Usage remains separated by execution attempt.

## Database and rollout

`TeamRoutingPolicy` adds one JSON configuration row per team, a positive revision and update timestamp. A team foreign key and primary key enforce ownership/uniqueness. Shared Zod contracts validate the complete configuration at both HTTP and database service boundaries; SQL adds basic JSON shape/revision invariants. Configuration replacement locks the team row and checks its revision in the same transaction, serializing concurrent writers without mixing defaults from one update with routes from another. This briefly shares the team lock used by accounting; transactions have a two-second acquisition allowance, five-second statement timeout and eight-second execution timeout.

Apply generated migration `0008_team_routing` followed by hand-authored `0009_routing_invariants` before deploying. The second migration atomically expands the strict trace allowlist and adds policy invariants; it takes a trace table lock/scans existing rows under lock/statement time bounds. Upgrade strict trace readers/consumers before enabling the new producer, as with provider attribution. Existing rows remain valid, and no team policies are invented or backfilled. Retain compatible readers/consumers and the expanded allowlist during a producer rollback.

No new service, framework, ORM, dependency or runtime environment variable is introduced. Policy reads add a PostgreSQL round trip to inference; fastest adds a bounded-time analytical query. Database failure is therefore an inference dependency for enforcing team policy. Redis configuration caching and a direct latency accumulator may be considered after measurements justify their complexity. Production throughput, UI controls and real-provider policy comparisons are not yet verified.

## Verification

The single-service HTTP tests use fake identity/policy/budget/provider dependencies and cover two authenticated teams, route/default isolation, streaming/non-streaming ranking, scores, observation fallbacks, admin authorization/validation, optimistic revision errors, explicit/disallowed/unknown models, and allowlist-preserving fallback/chaos. Dedicated disconnect regressions reproduce the pre-fix race during pending policy and latency lookups and verify no budget reservation or provider call occurs after cancellation. Ranking unit tests cover exact quotes, ties, output-cap eligibility, identical model names at different providers and invalid telemetry.

Independent PostgreSQL component tests cover durable reads, atomic complete updates, two-client revision conflicts, inactive/missing teams, JSON/revision invariants, recent successful-attempt median selection and deduplication/time/model exclusions, and persisted policy trace fields. CI runs `test:routing` after migrations, using `ROUTING_COMPONENT_TEST_URL`; this is a test-only connection setting. No paid provider calls or cross-service end-to-end verification are required or claimed.
