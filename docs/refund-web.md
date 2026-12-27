# Refund support on the web

Run the private [refund agent service](refund-agent.md#browser-service) and the existing web console. Set the service's `REFUND_PUBLIC_ORIGIN` to the web console's exact origin, such as `http://127.0.0.1:3000` for development. Set `REFUND_AGENT_ORIGIN` in the web process environment if the service is not at `http://127.0.0.1:4002`. The origin is server-side. Open `/refund` or select **Refund demo** in the console navigation.

Sign in with the access code for the selected demo customer. Use an order ID from **Your orders** or ask the assistant about one. If the policy produces an eligible quote, review the order, amount and affected item before selecting **Confirm simulated refund**. The result shows the recorded reference. The page also shows any simulated escalation and the request IDs in **Tool activity**.

The web route forwards only the refund operations, the refund session cookie, and the browser Origin to the private service. Gateway API keys and demo access codes are never sent to a model. The application uses mock customer data and does not move money.
