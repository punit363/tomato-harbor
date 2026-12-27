# Model experiments

Experiments are opt-in through the gateway’s `TOMATO_EXPERIMENTS_JSON` configuration. Use stable IDs for a fixed configuration. Give a new split or provider pairing a new experiment ID so the reports remain interpretable. The gateway loads these settings on startup. Existing workspaces own the HTTP, queue and report code. The opt-in shadow worker runs as a separate process from the same image.

```json
{
  "ab": [
    {
      "id": "feed871c-62f4-4a81-9607-3146fa4d6a22",
      "teamId": "f030240f-bb6e-4214-8abe-48110c9ab53a",
      "a": "openai",
      "b": "gemini",
      "variantBPercent": 20
    }
  ],
  "shadow": {
    "id": "694ef81a-967f-42d7-a7dd-648dfa63ee64",
    "teamId": "f030240f-bb6e-4214-8abe-48110c9ab53a",
    "provider": "gemini",
    "model": "<configured Gemini model ID>",
    "samplePercent": 5
  }
}
```

## Sticky A/B

A team sends `model: "auto"` and a UUIDv4 `X-Tomato-Session-Id`. The gateway hashes the team, session and experiment IDs into a bucket. It places the assigned provider first when both providers are allowed by the existing team route. It skips assignments for pinned and chaos traffic, contest keys, explicit models and requests without a valid session ID. The circuit breaker, fallback and normal accounting still govern actual execution. Assigned and serving providers are persisted independently as request metadata. Sessions that use the same ID and configuration receive the same assignment.

`GET /api/admin/experiments/ab?teamId=<uuid>&experimentId=<uuid>` returns request, success, error and cancellation counts, assigned versus serving providers, fallbacks, schema outcomes, p50/p95 latency and confirmed trace spend. Add `from` and `to` as UTC ISO timestamps to select up to 31 days. The default is 24 hours. Metrics reflect persisted terminal traces and confirmed budget events. Refund resolution isn’t currently joined to model assignments, so its rate is null.

## Shadow comparisons

1. The gateway considers successful non-streaming requests from the configured team. Eligible requests contain one reviewed public FAQ question and no tools, schema or PII. The candidate provider must differ from the one that served the user.
2. Once the response finishes, a bounded best-effort producer queues the FAQ intent, timings, validity flags and identifiers. The payload carries neither user text nor model output.
3. The optional worker checks that the job still matches its active experiment and has not expired. It claims the request in PostgreSQL, reconstructs the reviewed public wording, and calls the candidate through the gateway with a dedicated team token and a 64-token output cap. Candidate traffic uses one pinned provider. The key must belong to a separate team, have RPM from 1 to 30, and have a positive finite INR allowance within `SHADOW_MAX_BUDGET_INR`.
4. A completed comparison stores candidate latency, output validity, status and confirmed cost when available. A crash after claiming can leave an unknown outcome. Replay never calls the candidate again for that request ID.

Configure `SHADOW_TEAM_KEY`, `SHADOW_BILLING_TEAM_ID` and `SHADOW_MAX_BUDGET_INR` in the private Compose environment, then explicitly enable the profile after setting the candidate team's budget:

```sh
docker compose --env-file .env.compose --profile experiments up -d --wait
```

`GET /api/admin/experiments/shadow?teamId=<uuid>&experimentId=<uuid>` returns up to 50 recent comparisons under the same time-window rules. It includes the primary's observed confirmed trace cost, candidate confirmed cost, and agreement on basic answer validity. The worker uses a canonical FAQ paraphrase, so the report compares outputs at the intent level. It does not score answer meaning or factual correctness. Lost or expired jobs may leave no result.

In the admin console, open **Experiments**, enter a Team UUID and choose A/B routing or Shadow traffic. The authenticated `GET /api/admin/experiments?teamId=<uuid>` endpoint fills in the current configuration. You can replace its UUID with an earlier experiment and select a reporting window. Both report routes accept the administrator bearer credential through the existing web proxy. Run the reproducible fixture with `bun --no-env-file infrastructure/verification/experiment-check.ts` after building package dependencies. It exercises sticky assignment, trace persistence, queue delivery, candidate metering, isolated budgets, authorization and replay. The fixture sends zero real provider requests.
