# Versioned pricing and INR quotes

This feature supplies the pricing foundation for later budget reservations, usage accounting and cheapest-model routing. It does not charge an account, enforce a budget, call a provider or change existing inference behavior. The current snapshot is loaded at startup; changing it requires a gateway restart. Historical snapshots are not yet stored in a database: retain configuration revisions and quote snapshots for reproducibility until the usage ledger is implemented.

## Operator configuration

Set `PRICING_CONFIG_JSON` to a JSON object in the gateway environment/root `.env`. Blank or unset means pricing is unavailable. No provider rate or exchange rate is assumed. If configured JSON is invalid, startup reports only `PRICING_CONFIG_JSON`, without echoing the JSON or source URL. The maximum is 256 models and 256 KiB of configuration.

The following values are **synthetic examples**, not current provider prices or currency guidance. The model ID is deliberately fictional. Replace rates, source URLs, model IDs, dates and exchange assumptions with verified operational values before use. Source URLs are recorded metadata; this module does not fetch or verify them.

```json
{
  "label": "synthetic-demo",
  "fx": {
    "usdToInr": "80",
    "asOf": "2026-12-25T00:00:00Z",
    "sourceUrl": "https://example.com/synthetic-fx"
  },
  "models": [
    {
      "provider": "openai",
      "model": "synthetic-model",
      "inputUsdPerMillion": "1",
      "cachedInputUsdPerMillion": "0.5",
      "outputUsdPerMillion": "2",
      "sourceUrl": "https://example.com/synthetic-rates"
    }
  ]
}
```

Use quoted decimal strings, not JSON numbers, scientific notation, negative values or floating-point arithmetic. Rates accept up to nine integer digits and nine fractional digits. FX must be positive; explicit model rates may be zero. Cached input must not cost more than uncached input in this supported flat-rate profile. No duplicate provider/model tuples or unknown fields are accepted. Both providers can use the same model ID with independent rates. HTTPS source URLs cannot contain embedded credentials. FX `asOf` must be an ISO datetime with timezone; it is normalized to UTC and records an assumption, not an automatically scheduled effective date. The module does not validate freshness or automatically refresh prices.

For a root `.env`, assign the compact JSON as a single quoted value, for example `PRICING_CONFIG_JSON='{"label":...}'` using the full object rather than the ellipsis. Avoid placing real credentials in pricing metadata. The Turbo dev task explicitly permits this environment variable. Existing Bun dev/start commands load root `.env`.

## Version identity

`pricing/pricing-catalog.ts` validates and copies the configuration, normalizes money to nine decimal places, sorts models by provider/model and freezes the snapshot and nested objects. A SHA-256 digest of canonical schema version, label, FX metadata and all model entries becomes `pricing-v1-<digest>`.

Equivalent model ordering, JSON field ordering, decimal spelling and timezone spelling produce the same ID. Any substantive rate, source, FX or label change produces a new ID. The ID identifies content; it is not a signature or proof that the operator's rates are correct. A version is stable across restarts with the same configuration. Schema version 1 also defines the arithmetic/rounding rules documented here. Future changes to these rules need a new schema/version format.

## Administrator API

These endpoints use the existing administrator bearer key and identity-store availability checks. Team inference keys cannot access them. Responses are `Cache-Control: no-store`. No pricing mutation endpoint is provided.

- `GET /api/admin/pricing` returns the immutable active snapshot and version.
- `POST /api/admin/pricing/quote` calculates a quote using that snapshot.

Quote body:

```json
{
  "provider": "openai",
  "model": "synthetic-model",
  "inputTokens": 1000,
  "cachedInputTokens": 200,
  "outputTokens": 100
}
```

`inputTokens` includes cached input; `cachedInputTokens` defaults to zero and must not exceed input. Input/output counts and their sum must be nonnegative safe integers. Cached input is a subset, so `totalTokens` is input plus output, without counting cache twice. Optionally provide `expectedPricingVersion` from the GET response; a mismatch returns 409 rather than silently using a changed snapshot. Exact provider/model identity is required: `auto` does not resolve a price.

The synthetic example above returns `totalNanorupees: "88000000"` and `totalInr: "0.088000000"`: 800 uncached tokens at $1/million, 200 cached tokens at $0.50/million and 100 output tokens at $2/million total $0.0011, converted using the configured synthetic 80 INR/USD. The result includes pricing version, currency, monetary unit, rounding rule, usage, selected model rates, source metadata and FX assumptions. Money is serialized as strings, including values beyond JavaScript's safe integer range.

| Condition                                           | Response                                  |
| --------------------------------------------------- | ----------------------------------------- |
| Missing/invalid administrator credential            | 401                                       |
| Administrator/authentication storage not configured | Existing authenticated-route 503          |
| No pricing snapshot configured                      | 503 / pricing_not_configured              |
| Invalid usage/quote body                            | 400 / invalid_pricing_quote               |
| Exact provider/model has no price                   | 400 / pricing_unknown_model               |
| Supplied expected version differs                   | 409 / pricing_version_mismatch            |
| Valid quote                                         | 200 with reproducible pricing assumptions |

## Arithmetic and integration boundaries

`pricing/decimal.ts` converts validated decimals to integers scaled by 10^9. `pricing/quote.service.ts` subtracts cached input once, multiplies token counts by the relevant USD-per-million rates, then multiplies by the FX rate using BigInt. It divides the combined numerator by 10^15 to obtain nanorupees, rounding **up once for the aggregate charge**. One nanorupee is 10^-9 INR. It does not round per token category or per token, and it never converts money through a JavaScript Number.

This is an exact quote for the supplied counts and flat-rate profile, not proof of the provider's bill. Inputs are operator-supplied; provider-reported usage mapping, missing/uncertain usage, per-attempt settlement, budget reservations and durable ledger persistence remain subsequent tasks. Streaming usage is not collected or charged here. No fake token estimate is passed off as actual usage. Tool/API fees, audio/image token categories, tiered or long-context pricing, batch discounts, currency fees and taxes are outside this profile. Do not use flat-rate quotes for unsupported billing modes; later accounting must reject or explicitly support them. Zero price is allowed only when explicitly configured, never as the fallback for missing pricing.

## Verification

Tests use synthetic prices, injected identity dependencies and a single isolated Express service. They cover deterministic versions, rate/source/FX changes, immutable snapshots, exact cached-input calculations, fractional rounding, large counts, invalid metadata, unknown models, version conflicts, no-config behavior and administrator authorization. No real rates were fetched, no provider credits consumed and no whole-system E2E scenario was executed.
