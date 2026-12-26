# One automatic structured-output repair

Task 3.14 builds on [Ajv output validation](output-schema-validation.md). A complete answer containing malformed JSON or failing the requested schema can receive one correction generation. Valid output returns unchanged. A second invalid answer returns a controlled error; there is no recursive repair.

## Eligibility and bounded feedback

Only a `schema_output_invalid` validation failure with explicit worker feedback is eligible. JSON syntax failures use `invalid_json`; schema mismatches use a fixed allowlist of Ajv keyword categories such as `type`, `required` or `enum`, falling back to `schema_mismatch`. Actual field paths, missing field names, enum values and raw Ajv diagnostics are not returned by the worker. Feedback is transient prompt data, not observation metadata.

Refusals, tool-call answers, incomplete/truncated/content-filtered responses, invalid stream identity/order, provider/transport errors, worker failures/deadlines and resource limits do not start repair. Duplicate-key or lossy-number JSON is unsafe rather than repairable. Admission schemas still fail before any provider work. This is not a mechanism to override a model refusal.

## Request and provider flow

1. `prepareOutputValidation` snapshots the sanitized schema. `createOutputRepair` snapshots the original sanitized request before any provider execution, preserving the schema and conversation even if an adapter later mutates its input.
2. Initial execution retains normal resilience behavior. `createChatExecution` remembers the actual candidate that returned the answer, including after fallback; it does not trust the model string echoed inside the response.
3. When eligible output fails, the repair controller consumes its one-use allowance before asynchronous admission. `buildRepairRequest` appends one user message containing fixed correction instructions, bounded feedback and the failed answer encoded as JSON data. The response format still supplies the original schema. The combined request must fit 1 MiB; oversized input is rejected without another provider call.
4. The complete repair request passes a fresh team topic-policy read and PII redaction. Generated phone/email/etc. values therefore cannot be sent back upstream unredacted. A newly changed team policy can block repair content. These checks use a child trace context so the original admission's policy revision/PII counts are not overwritten.
5. Repair is pinned to the actual initial provider/model. It keeps circuit admission, deadlines, configured output caps, a new budget reservation, settlement and attempt tracing. Provider transport retries and fallback are explicitly disabled for repair; the official SDK already has automatic retries disabled. Tools and tool selection are removed from the correction request; existing conversation history and remaining generation parameters are retained.
6. Validate the corrected answer with the original validator. Only a valid final answer is delivered. The repaired validation has no repair callback, and the controller also enforces a one-use allowance. Repair failure is never wrapped into a new first attempt.

For example, if the schema requires boolean `approved` and numeric `amount`, `{"approved":"yes","amount":250}` generates `type` feedback. The model can correct it to `{"approved":true,"amount":250}`. If it produces another mismatch, the client receives a safe 502 without either failed answer.

Fixed instructions and quoted failed content guide correction, but do not guarantee that an answer is factually equivalent to the original intent. Ajv verifies shape/constraints; application authorization and business decisions remain separate.

## Accounting, routing and limits

Every provider invocation receives a distinct reservation under the same incoming request ID. The initial call settles before repair admission; unused capacity from its reservation is not a reusable authorization for another call. Insufficient remaining budget returns the existing 429 and preserves the original usage. Concurrent requests share the existing atomic team balance checks.

Both generations are billable when provider usage is confirmed. Missing usage alone does not make a completed answer ineligible: its uncertain hold remains active while repair undergoes a separate admission check. Failure/cancellation before repair usage is confirmed retains the existing uncertain hold. No settlement is refunded because generated content was invalid. Repair does not consume a second incoming-request RPM slot; the extra generation is controlled by budgets and output limits.

The successful response's `usage`, ID and model belong to the delivered provider answer, not a synthetic sum of discarded and delivered answers. Use the ledger and correlated budget events for total request spending across both generations, retries and fallback. Normal route selection counters and fallback headers describe the initial route; repair has separately tagged attempts and does not inflate `routeAttempts`. Serving attribution is updated to the repaired response before headers commit.

Existing schema-worker/content/stream limits apply to each validation and generation. The combined repair-request cap adds a separate admission bound. A repair can add one provider latency plus input checks and validation overhead. No performance target is claimed or new dependency, workspace, service or environment variable is introduced.

## Streaming and cancellation

The initial schema-constrained stream is consumed through final usage before validation when within limits. If repair is needed, its buffered events are discarded. A second, separately accounted stream is consumed and validated with no repair callback. Only the corrected stream is replayed through the existing SSE writer, preserving client usage filtering and `[DONE]`. No synthetic concatenation of answers or usage events is performed. Ordinary chat streaming remains incremental.

Client cancellation is checked before repair admission, after fresh policy lookup and before provider execution/delivery. Cancellation during active repair aborts upstream; cancellation after validation can still stop replay. A buffer overflow or provider failure during repair cannot expose partial buffered output or start another generation.

## Safe trace evidence and rollout

Repair attempt and budget events have `attemptPurpose: schema_repair`, with their existing IDs, token/cost fields, status and latency. Terminal request events add `schemaRepairVersion: single-v1`, finite `schemaRepairStatus` (`admission`, `attempting`, `succeeded`, `failed`, `blocked`, `cancelled`) and bounded elapsed `schemaRepairDurationMs` on completed repair decisions. Duration covers repair admission, generation and validation and is capped at five minutes. Pending states omit a final duration.

`attempting` means the provider execution pipeline was entered; budget or circuit admission can still prevent a physical upstream call. Attempt/budget records show that distinction. If the client closes before asynchronous work finishes, its terminal snapshot can truthfully retain `admission` or `attempting` alongside request status `cancelled`, rather than inventing a finished repair decision. Success indicates validation succeeded, independently of later client delivery cancellation.

The initial provider attempt can be operationally successful while its answer is invalid. A successful repair yields final `schemaValidation: valid`; failed repairs retain the appropriate final schema/error outcome. No raw schema, failed/corrected answer, prompt, validation path or content hash is added to observations. Original admission guard metadata remains original; repair-level guard failures appear as blocked repair outcomes and controlled API errors.

Apply `0014_repair_trace_metadata` before deploying producers and upgrade strict trace readers/workers first. This transactional allowlist/check-constraint migration preserves previous trace constraints and existing rows, using five-second lock and thirty-second statement limits. There is no Prisma model/table change. Retain compatible constraints/readers during producer rollback. Implementation verification does not perform production deployment/migrations.

## Verification scope

Isolated HTTP component tests use fake providers/stores. They cover completion and streaming success/failure, exact two-generation limits, schema snapshotting, output caps, tool disabling, PII redaction, fresh policy rejection, cancelled repair admission/execution, independent and contended budgets, normal fallback followed by pinned repair, transport retry suppression and safe traces. Existing validation tests now expect a single unsuccessful repair for eligible invalid content; invalid output remains withheld and both generations settle.

Independent worker/database checks verify repair metadata bounds, privacy rejection, replay and migration compatibility. No paid/live-provider or cross-service end-to-end testing is claimed. Automatic correction improves recoverability, not guaranteed correctness or full production readiness.
