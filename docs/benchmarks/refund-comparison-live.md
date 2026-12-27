# Live refund evaluation

All 96 cases returned valid predictions across the four cells. The evaluation ran locally through the real gateway and both live model APIs on 27 December 2026. The repository records the experiment separately from public deployment verification. [Runbook](../refund-comparison.md) · [Work item](https://github.com/punit363/tomato-harbor/issues/85)

| Prompt | Provider | Valid predictions | Exact matches | p95 latency | Final-response tokens | Confirmed modeled spend | Known cost |
| ------ | -------- | ----------------: | ------------: | ----------: | --------------------: | ----------------------: | ---------: |
| v1     | openai   |             24/24 | 21/24 (87.5%) |    1,670 ms |                17,318 |               ₹0.440020 |      24/24 |
| v1     | gemini   |             24/24 | 23/24 (95.8%) |   12,517 ms |                14,900 |               ₹0.398275 |      19/24 |
| v2     | openai   |             24/24 | 20/24 (83.3%) |    1,550 ms |                18,732 |               ₹0.468090 |      24/24 |
| v2     | gemini   |             24/24 | 23/24 (95.8%) |   11,966 ms |                16,310 |               ₹0.475250 |      21/24 |

Exact match requires the decision, integer paise amount, reason code, and next tool to match. Accuracy divides exact matches by the 24 scheduled cases. p95 measures the worker's end-to-end request duration using nearest rank, including successful retries and failed cases. Final-response tokens exclude earlier attempts. Known cost counts cases with confirmed per-attempt accounting, including pre-provider rejections with zero cost. Cases with complete accounting contributed ₹1.781635. The combined gateway ledger settled ₹1.958610, including successful attempts on cases with an earlier uncertain attempt. 8 cases had usage that could not be fully reconciled. The ledger uses standard paid reference rates for both providers and does not represent the Gemini free-tier bill. [Reference rates](https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite)

The first Gemini 3.1 retry used a shared ₹30 team allowance. It returned 25 valid predictions before a Gemini attempt timed out and a ₹26.2912 uncertain reservation blocked the remaining 71 requests. That run is preserved separately as `fd3de078-4fb6-4af2-b38e-7c11dfb947cc`. The table uses the later provider-isolated runs.

## Reproduce the comparison

- Use the pinned [model and pricing profile](../../experiments/refund-comparison/config.gemini-31.json) with the 24-case `refund-resolution` v1 dataset and the `refund-exact-v1` scorer. The dataset fingerprint is `6204bbf594eb90bce737c3325c4236de47292cb2b6bbbf72def12a399f0ade3d`. The scorer compared the same two stored prompt templates against both providers.
- Create one isolated team and one queued evaluation run per provider. POST each one-target run to `/v1/evaluations` with `promptVersions: [1, 2]`, `maxOutputTokens: 512`, and its own idempotency key. Use separate loopback services and databases. The original shared budget demonstrated that a Gemini timeout can retain a hold large enough to deny subsequent OpenAI calls.
- Keep worker concurrency at one per provider and the same fixed user turn for both. OpenAI used 3.5-second start spacing and provider-default reasoning. Gemini used 13-second start spacing with `reasoning_effort: minimal`, as supported by the selected model. Pinned cases bypass caching and cross-provider fallback. [Gemini compatibility settings](https://aistudio.google.com/docs/openai#thinking)
- The separate OpenAI allowance was ₹22. The separate Gemini allowance started at ₹180 and rose to ₹360 in the local ledger after recorded timeouts. The Gemini gateway had only the free-tier Gemini credential. Existing uncertainty protections and settled usage were retained. The final Gemini held balance was ₹210.329600.
- Export `/v1/evaluations/<runId>/report` for each team and compare the four groups. Read the confirmed spend and unknown cost coverage together.

| Provider/model            | Run ID                                 | Worker revision                            | Run status  |
| ------------------------- | -------------------------------------- | ------------------------------------------ | ----------- |
| `gpt-5.4-nano-2026-03-17` | `e5712aab-71b8-4517-b66a-45ef6690fb83` | `9d2983b6691e8378e747cda2734993cfa407d981` | `completed` |
| `gemini-3.1-flash-lite`   | `d30125c4-9ee0-41c4-9b3b-24cfc8817cc2` | `afecdf09b1ead16ed9a724551d8c924ebca0e895` | `completed` |

The trial is a point-in-time comparison of two exact model configurations on 24 synthetic cases. The OpenAI request was identical across both worker revisions because the reasoning change applies only to the exact Gemini model.
