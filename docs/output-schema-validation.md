# JSON Schema output validation

Task 3.13 adds local Ajv 8 validation to `response_format.type = json_schema`. Schema forwarding alone does not prove that a provider returned the promised structure. Both `strict: true` and `strict: false` provider options receive the same local checks. Text and `json_object` requests retain their existing behavior.

## Request and result

```json
{
  "model": "auto",
  "messages": [{ "role": "user", "content": "Return a refund decision." }],
  "response_format": {
    "type": "json_schema",
    "json_schema": {
      "name": "refund_decision",
      "schema": {
        "type": "object",
        "properties": {
          "approved": { "type": "boolean" },
          "amount": { "type": "number", "minimum": 0 }
        },
        "required": ["approved", "amount"],
        "additionalProperties": false
      }
    }
  }
}
```

`{"approved":true,"amount":250}` passes. String values such as `"approved":"yes"` and `"amount":"250"` fail. A successful completion retains the provider's original JSON string, envelope, identifiers and usage. Validation never coerces types, inserts defaults, removes additional fields or rewrites output. JSON fences and prose surrounding an object are not accepted as JSON.

## Supported schema profile

Ajv's draft-07 implementation handles types/unions, object properties, required fields, additional properties, enums/const, numeric/string/array constraints, combinators and resolvable local definitions/references. Unknown keywords, invalid schemas, unresolved references, asynchronous schemas and unsupported dialects are rejected. No custom keywords, format plugins, remote schema loader or shared caller-schema registry is installed. For example `format: email` is rejected rather than silently ignored. No schema compilation performs network access; known built-in meta-schemas are local.

A schema object is required, even though the compatibility request parser historically allowed it to be omitted. Admission snapshots the schema after input PII processing and before routing or provider reservation. Later provider-side object mutation cannot change this snapshot. The existing single-choice billing profile applies. Full draft-2020-12 support and provider-specific schema-subset guarantees are outside this slice.

Caller schemas are treated as untrusted work. Serialized schema size is limited to 32 KiB; schema traversal allows 2,048 nodes and 32 levels. Compilation or validation happens in short-lived Bun-compatible worker threads with a 1.5-second deadline per job, including startup, and at most four simultaneous jobs per gateway process. There is no waiting queue; saturation returns a controlled 503. Each request compiles at admission and recompiles for output validation, without occupying a worker slot during provider execution. This deliberately trades worker startup/compilation overhead for simple bounded lifetime and no unbounded validator cache. The overhead is unbenchmarked. Threads are CPU-work isolation, not a separate process or a hard memory sandbox; input/size/concurrency bounds also limit exposure.

See [Ajv's untrusted-schema guidance](https://ajv.js.org/security.html) and [validation options](https://ajv.js.org/options.html). Production options stop at the first failure and disable data modification, logging and verbose diagnostics.

## Output acceptance and streaming

A final answer must have exactly one choice at index zero, assistant content and a `stop` finish reason. Refusals, tool-call answers, missing/empty/non-JSON content and truncated/content-filtered answers cannot be presented as a validated structured result. Normal tool calling without `json_schema` is unchanged. Tool calls returned while a final schema is requested are rejected rather than executed by the gateway.

Structured streams are consumed into a bounded buffer before sending SSE headers or events. The collector requires consistent response identity, one choice, no refusal/tool calls, a terminal stop and no subsequent choice content. Usage-only events after completion are retained. After successful validation, original events are replayed through the existing backpressure-aware SSE writer, preserving usage filtering and `[DONE]`. Clients therefore receive a delayed burst, not incremental provider tokens, for schema-constrained requests. Ordinary streams remain incremental.

The stream buffer permits at most 8,192 chunks and 1 MiB of serialized events; validated content permits 512 KiB. Completed JSON is parsed and checked for duplicate decoded keys, lossy/nonfinite numbers, depth beyond 32 and source-token traversal beyond 10,000. Unsafe output fails rather than silently accepting information discarded by parsing.

## Request flow and accounting

1. Authentication, RPM, request parsing and supported-profile/topic checks run first.
2. Input PII protection produces the request forwarded upstream. `prepareOutputValidation` snapshots and compiles its schema before routing, provider admission or charges.
3. Existing routing, circuit breakers, timeouts, reservations and provider execution run unchanged.
4. Non-streamed completions settle reported provider usage before local validation. Streams are consumed through their final usage event before validation when within buffer limits.
5. `OutputValidator.completion` or `validatedStream` rejects incomplete/nonconforming answers. Schema validation failures sit outside provider retry/fallback, avoiding unrequested extra billable attempts or unhealthy circuit marks.
6. On success, the original answer is delivered. On failure, a fixed error is returned without schema, output, field paths or Ajv diagnostics. Provider costs are not refunded because its output was invalid.

If the buffer overflows, a client disconnects or upstream work stops before usage is confirmed, existing uncertain-usage reservations remain held for reconciliation. Early iterator closure cancels/cleans up the provider path. Client cancellation during admission terminates the worker and cannot proceed to provider work. Cancellation during output validation cannot emit buffered content. Task 3.14 now adds [one guarded repair generation](schema-repair.md) for eligible JSON syntax/schema failures. Noneligible failures still terminate immediately.

## Errors and observations

| Result                                                | HTTP / code                         |
| ----------------------------------------------------- | ----------------------------------- |
| Missing/invalid/unsupported schema                    | 400 `schema_invalid`                |
| Schema serialized-size or compilation-deadline limit  | 400 `schema_limit`                  |
| Invalid JSON, failed constraints or incomplete answer | 502 `schema_output_invalid`         |
| Output/buffer size or validation deadline             | 502 `schema_output_limit`           |
| Worker failure or capacity saturation                 | 503 `schema_validation_unavailable` |

Schema node/depth failures are invalid schemas. Ordinary provider errors keep their existing mappings. Invalid schemas incur no provider reservation; invalid generated answers still incur confirmed provider usage. Workers discard diagnostics/stdout/stderr and send only finite outcome codes to the gateway.

Terminal request events add optional `schemaValidatorVersion: ajv8-draft7-v1` and `schemaValidation` (`pending`, `ready`, `valid`, `invalid_schema`, `invalid_output`, `limit`, `unavailable`). Pending/ready describe cancellation or failure before a final validation decision; they do not claim a valid result. Schema text, names, output, Ajv errors and content hashes are not added to observations. Attempt traces still describe provider execution; a successful provider attempt can have a terminal request error because its output was invalid.

## Rollout and verification

Apply `0013_schema_trace_metadata` before deploying the new producer, and upgrade strict trace contracts/readers/workers first. This transactional allowlist/constraint migration preserves earlier privacy checks and old events, under five-second lock and thirty-second statement limits. No Prisma model/table, environment variable or service is added. Ajv is an exact gateway runtime dependency and the Bun lockfile records it. Keep compatible readers/constraints during producer rollback.

Tests use isolated worker jobs, one HTTP service with fake provider/storage dependencies and independent PostgreSQL trace checks. They cover no coercion/mutation, constraints/references, schema isolation, deadlines/saturation/cancellation, buffered replay, malformed/truncated/refused/tool responses, safe metadata, billed invalid output, uncertain overflow and no validation-triggered fallback. The existing structured-forwarding test now returns schema-conforming synthetic output.

No paid providers, cross-service E2E, production migration/deployment or performance benchmark is claimed. This validates shape and constraints, not factual accuracy, business authorization or output PII redaction.
