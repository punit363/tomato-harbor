# Refund agent

The `apps/refund-agent` workspace owns the refund application's model conversation. It uses the existing OpenAI SDK against Tomato's gateway with a dedicated team key. The client requires HTTPS or loopback HTTP, rejects redirects and disables SDK retries. The gateway handles provider credentials, routing, usage accounting and per-attempt tracing.

The application sends system instructions, the customer's message and its tool definitions. When the gateway returns tool calls, the loop validates the completion, executes only tools in its application registry, and sends tool results with the corresponding call IDs. Supported Gemini thought signatures are retained in the assistant turn for provider continuation. A plain final reply stops the loop. Eight completions are allowed, and tool calls on the last completion are skipped because the model has no remaining turn to consume them.

The caller gets the gateway request IDs, a session UUID and tool outcome codes. Tool arguments, raw upstream errors and credentials are excluded from that operational summary. The loop has component tests with an intercepted SDK transport. The reference refund tools and local CLI build on this workspace.
