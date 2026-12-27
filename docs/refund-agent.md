# Refund agent

The `apps/refund-agent` workspace owns the refund application's model conversation. It uses the existing OpenAI SDK against Tomato's gateway with a dedicated team key. The client requires HTTPS or loopback HTTP, rejects redirects and disables SDK retries. The gateway handles provider credentials, routing, usage accounting and per-attempt tracing.

The application sends system instructions, the customer's message and its tool definitions. When the gateway returns tool calls, the loop validates the completion, executes only tools in its application registry, and sends tool results with the corresponding call IDs. Supported Gemini thought signatures are retained in the assistant turn for provider continuation. A plain reply returns to the caller. The CLI keeps the conversation open for follow-up details until a quote is confirmed or declined, the operator enters `/exit`, or the session stops. The eight-completion limit applies to the whole session, including clarifications. Tool calls on the last completion are skipped because the model has no remaining turn to consume them.

The caller gets the gateway request IDs, a session UUID and tool outcome codes. Tool arguments, raw upstream errors and credentials are excluded from that operational summary. The loop has component tests with an intercepted SDK transport. The reference refund tools and local CLI build on this workspace.

## Run the local refund demo

Seed the [mock orders](mock-orders.md) immediately before an eligibility demo so the delivery timestamps are current. Create a dedicated, budget-limited gateway team key. Use a private environment file containing only these settings:

```dotenv
DATABASE_URL=postgresql://tomato:tomato@127.0.0.1:5432/your_demo_db
REFUND_AGENT_GATEWAY_ORIGIN=http://127.0.0.1:4000
REFUND_AGENT_TEAM_KEY=tm_REPLACE_WITH_DEDICATED_TEAM_KEY
REFUND_AGENT_CUSTOMER_ID=demo-alex
```

From the repository root, apply migrations to the demo database, then build and run the interactive CLI:

```sh
bun run build
bun --env-file=/path/to/private-refund.env apps/refund-agent/dist/index.js
```

Try asking about one missing Paneer wrap in order `DEMO-1001`. The order lookup is scoped to the selected demo customer. The eligibility tool uses the stored line price and purchased quantity to quote the missing item's value. The policy tool explains the demo rules, and the status tool looks up any previous refund. Any case requiring manual review can create a simulated escalation record, with one ticket per customer and CLI session.

The CLI displays the order, reason, line/quantity if applicable, and exact paise amount before asking for the displayed confirmation phrase. The agent cannot supply this approval through a model tool call. Quotes are held in memory for five minutes and superseded by a new check. On confirmation the application invokes the same issue tool directly, so an extra paid completion is unnecessary. The database locks the owned order and priced lines, rechecks eligibility and amount, and records at most one simulated refund. This CLI runs locally with an operator-selected synthetic identity. The future web demo will supply customer identity and approval through its own authenticated session flow.

The CLI prints safe tool outcome codes and gateway request IDs for lookup in **Traces**. It does not call a payment processor or deliver escalation messages.

## Browser service

The private Express service uses the existing database and gateway settings plus `REFUND_PUBLIC_ORIGIN` (the exact public browser origin) and separate `REFUND_DEMO_ALEX_CODE` and `REFUND_DEMO_SAM_CODE` values. Generate each 43-character code from 32 random bytes, for example with `bun -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))'`. Treat the values as private demo access codes. The service binds to `127.0.0.1:4002` by default and supports a separate `REFUND_AGENT_HOST` and `REFUND_AGENT_PORT`. Start it with `bun --env-file=/path/to/private-refund.env apps/refund-agent/dist/serve.js` from the repository root after building.

Login maps an access code to its synthetic customer. Sessions live in the service process for 30 minutes and use an HttpOnly, SameSite=Strict cookie with Secure enabled for HTTPS. Writes require the configured Origin. Confirmation is separate from chat. It requires the exact proposal UUID, order and amount, serializes writes within the session, and returns the same recorded result when the identical confirmation is retried. PostgreSQL continues to enforce one simulated refund per order across sessions and process restarts. Restarting the process clears browser conversation and quote state.
