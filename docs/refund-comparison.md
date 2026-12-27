# Two-prompt, two-model refund comparison

Task 4.06 executes the 24-case dataset in four cells: prompt v1/v2 × OpenAI/Gemini. These tools prepare a reproducible 96-primary-request experiment. Their unit tests are synthetic, and preparing this configuration is not evidence that the experiment has run. Publish only an exported report from an observed live run, including failures, incomplete coverage and unknown cost.

[Observed four-cell live comparison](benchmarks/refund-comparison-live.md) records the results, exact model settings, and cost coverage.

## Low-cost plan and price assumptions

`experiments/refund-comparison/config.json` recommends the pinned `gpt-5.4-nano-2026-03-17` and `gemini-2.5-flash-lite`. Both appeared in the configured accounts' model-list responses during preparation; that does not establish successful generation or project quota. They were chosen for this short contest experiment. OpenAI marks GPT-5.4 nano as deprecated. Google restricts Gemini 2.5 Flash-Lite generation to projects with prior Gemini 2.5 usage. [Google access notes](https://aistudio.google.com/docs/deprecations#gemini-2.5-flash-models) If a target is unavailable, record the error and obtain a new reviewed plan rather than silently switching models.

Official reference rates, checked during preparation:

| Target                | USD per million input / cached input / output tokens | Source                                                                                           |
| --------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| GPT-5.4 nano          | 0.20 / 0.02 / 1.25                                   | [Model documentation](https://developers.openai.com/api/docs/models/gpt-5.4-nano)                |
| Gemini 2.5 Flash-Lite | 0.10 / 0.01 / 0.40                                   | [Developer API standard pricing](https://aistudio.google.com/docs/pricing#gemini-2.5-flash-lite) |

Gemini's eligible free-tier tokens may be free. The ledger uses the paid standard reference rates conservatively; it cannot determine invoice credits, taxes or the account's free-tier eligibility. The pricing snapshot uses **INR 100 per USD as an explicit conservative operator valuation, not a market exchange-rate quote**. This document is the source for that assumption. Replace/review it for production accounting.

The proposed dedicated team allowance is INR 15, with 512 output tokens, one worker lane, 13-second request spacing and normal team RPM/budget controls. Input reservations retain the verified provider context ceilings (400000 OpenAI, 1048576 Gemini), rather than assuming a tokenizer estimate is a hard bound. Gemini's output ceiling is 65536 and OpenAI's 128000; each case still requests only 512.

Offline preflight prints both per-attempt reservations and an all-attempt/full-context bound. With this snapshot, a single reservation is at most INR 10.50624, and the three-attempt/full-context envelope is INR 2674.11456. The latter is deliberately extreme and **is not an expected bill or an authorized allowance**. Normal atomic admission uses the INR 15 allowance against settled spend and active/uncertain holds. If insufficient capacity remains, cases fail rather than enlarging the allowance. Completing every case is not guaranteed under that cap. Actual short-request costs should be read from observed settlements; no estimated benchmark total is claimed here.

## Code and prompt design

The existing gateway workspace contains `src/evaluations/comparison`:

- `plan.ts` validates the non-secret configuration, fixes the dataset fingerprint, hashes both source templates and calculates exact reservation bounds with the existing pricing engine.
- `workflow.ts` provisions only a newly created comparison team, configures its budget/routing and saves immutable prompt versions. v1 uses the starter prompt. v2 makes rule ordering, authoritative facts, missing values, integer paise and the exact next-tool recommendation more explicit. Neither template includes expected labels. Improvement is a hypothesis, not a guaranteed outcome.
- `state.ts` persists an owner-only receipt under `.comparison/`, which is gitignored, with exclusive command locking and atomic replacement. Its temporary access token is private; never publish this file.
- `http.ts` uses fixed same-origin paths, timeouts, response-size limits and no redirects, discarding raw server diagnostics.
- `cli.ts` separates offline planning/config writing from HTTP setup, paid launch and later report export.

There are no new services, dependencies, migrations or changes to existing teams/promotions in this slice. The previously added eval-worker performs inference; the tools only orchestrate its public contracts. Same-model bounded retry and one structured-output repair can add provider calls beyond the 96 primary cases. Completed/uncertain cases are not automatically rerun.

The worker sends the rendered versioned template as the system message and a fixed user request to evaluate the case. Both model targets receive the same message roles and JSON Schema. A one-case replay of the original system-only request received HTTP 400 for missing user content. With the user turn present, the same model returned HTTP 404 at generation. The metadata check still returned HTTP 200, so it cannot establish permission to generate. Compare all four cells from the same worker revision, and keep results from the earlier partial attempt separate.

## Commands

Run from repository root:

```sh
bun run --cwd apps/gateway comparison preflight ../../experiments/refund-comparison/config.json
bun run --cwd apps/gateway comparison write-env ../../experiments/refund-comparison/config.json
```

Preflight is offline and makes no HTTP requests. To check visibility of the exact plan model IDs using the existing provider keys, run `bun --env-file=.env infrastructure/verification/provider-access.ts --plan experiments/refund-comparison/config.json` from the repository root. It uses read-only metadata endpoints, checks the returned model identity, and reports deployed configuration separately from plan compatibility. It sends zero inference requests. Metadata access alone does not establish quota, generation support or ability to complete the 96-case run.

The comparison API origin accepts HTTPS or HTTP on loopback. The CLI checks this while building the plan and again before attaching the bearer credential.

`write-env` creates `.comparison/runtime.env` once, mode 0600, without printing its generated administrator key. It does not overwrite root `.env` or existing private files, start services or change databases. The command loads root `.env` first and the private overlay second. Treat the directory as secret because receipts/runtime configuration contain platform access credentials. Database/provider credentials remain in the existing environment unless explicitly overridden locally.

Use a dedicated local PostgreSQL database for this experiment. Apply migrations against that isolated database and put its URL in the private overlay before starting services. Do not migrate an unrelated deployment merely to run the benchmark. Preserve the database until results and traces are exported.

After review and the permission required by repository instructions, use separate terminals to start the gateway and worker with the same private overlay. From `apps/gateway` and `apps/eval-worker` respectively:

```sh
bun --env-file=../../.env --env-file=../../.comparison/runtime.env src/index.ts
```

The recommended gateway listens on 127.0.0.1:4010. Its `.env` provider keys stay server-side. Then run:

```sh
bun run --cwd apps/gateway comparison setup ../../experiments/refund-comparison/config.json
bun run --cwd apps/gateway comparison launch ../../experiments/refund-comparison/config.json
bun run --cwd apps/gateway comparison report ../../experiments/refund-comparison/config.json
```

Setup first verifies the gateway pricing version against the plan. It creates a dedicated named team and keeps the returned team key only in the private receipt. It then configures the cap/routing and verifies both prompt bodies. No existing team's settings or production pointer is modified. Interrupted setup can resume after team credentials are saved. If team creation's response was lost, it refuses to create another team automatically: reconcile that request first.

Launch checks the same plan digest, current pricing version, exact budget allowance and dedicated team identity/RPM. It POSTs the same saved UUID idempotency key on retry, so a lost launch response cannot create a second paid run. It does not reset the budget. Inference admission additionally requires configured provider keys, verified limits and working dependencies. The worker must be running to consume the run. The private overlay sets EVAL_REQUEST_INTERVAL_MS=13000 (about 4.6 starts/minute), reducing pressure on low free-tier RPM quotas. Provider quotas are project-specific; daily/token limits can still reject requests. Pacing alone adds about 21 minutes for 96 requests, plus latency, within the existing 30-minute run deadline only if provider work is sufficiently fast. A slow/quota-limited run may finish with failures; neither the deadline nor cap is enlarged automatically.

The report command polls the existing run for up to 35 minutes, then fetches its deterministic report into owner-only `.comparison/report.json`. It cannot relaunch an experiment. It refuses to overwrite an existing report; preserve/rename that file before another export. An interrupted polling command may be repeated. Keep private receipt and runtime files out of published evidence; share only reviewed report output with model IDs, prompt/dataset/scorer identity, time, errors, latency/cost/usage coverage and complete flags.

## Recovery and verification boundaries

Only one comparison command can hold the local lock. A process killed without cleanup may leave `operation.lock`; verify no comparison command is still running before manually removing that lock. Never delete a receipt merely to retry a failed network request. A changed plan requires a separate reviewed experiment, not reuse of a receipt with altered pricing/models.

Unit tests inject API responses and verify dedicated setup, fixed prompt versions, identical launch payloads across retries, cap/pricing drift rejection, interrupted-team handling, file permissions/locking and safe HTTP failures. They do not establish live provider compatibility. Actual run evidence and task completion are recorded separately; do not mark 4.06 complete based solely on merged tooling. Scoring is task 4.07, dashboard rendering remains 4.08.
