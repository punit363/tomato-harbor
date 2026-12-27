# Mock orders for the refund agent

The reference app's demo records live in the existing PostgreSQL database. The additive Prisma migrations create `mock_orders`, `mock_order_items` and `mock_refunds`. Orders carry a synthetic customer ID, status, integer paise total and fulfillment timestamps. Line IDs are scoped to an order. Foreign keys link items and refunds to an order. A unique index allows one simulated refund per order.

## Start with demo data

Apply migrations and explicitly seed the database configured for the demo:

```sh
bun run db:generate
bun run db:migrate
bun run --cwd packages/database db:seed:mock-orders
```

The seed performs one transaction and inserts items and the previous-refund fixture only for orders created by that transaction. Repeat runs preserve existing records, including refunds or other changes made after the original seed. The `DEMO-` IDs form the fixture namespace. Seeding is separate from migrations and application startup.

| Order     | Customer    | Scenario                                       |
| --------- | ----------- | ---------------------------------------------- |
| DEMO-1001 | `demo-alex` | Recently delivered with two item lines         |
| DEMO-1002 | `demo-alex` | Cancelled before dispatch                      |
| DEMO-1003 | `demo-alex` | In progress                                    |
| DEMO-1004 | `demo-alex` | Delivered with an existing simulated refund    |
| DEMO-1005 | `demo-sam`  | Delivered and owned by a different customer    |
| DEMO-1006 | `demo-alex` | Delivered outside the 24-hour reporting window |
| DEMO-1007 | `demo-alex` | Cancelled after dispatch                       |

Delivery ages are relative to the first seed. For repeatable demos on a later date, use a fresh disposable demo database so newly seeded timestamps reflect the new run.

## Reference app read boundary

`getMockOrderForCustomer` requires both an order ID and a customer ID and combines them in the same database query. Missing orders and other customers' orders both return null. A successful lookup returns ordered item lines and the prior refund when one exists. The future agent supplies the customer ID from its trusted session and uses the existing [refund policy](evaluation-dataset.md) to decide what is eligible. Table constraints protect record shape and duplicate refunds. The later write path is responsible for confirmation and policy checks, including refund amount bounds against the order and affected items.
