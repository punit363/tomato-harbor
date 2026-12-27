ALTER TABLE "mock_orders"
    ADD CONSTRAINT "mock_orders_total_bounds" CHECK ("total_paise" BETWEEN 1 AND 100000000),
    ADD CONSTRAINT "mock_orders_status_timestamps" CHECK (
        ("status" = 'delivered') = ("delivered_at" IS NOT NULL)
        AND ("delivered_at" IS NULL OR "delivered_at" >= "placed_at")
        AND (NOT "cancelled_before_dispatch" OR "status" = 'cancelled')
    );

ALTER TABLE "mock_order_items"
    ADD CONSTRAINT "mock_order_items_bounds" CHECK (
        "line_id" > 0 AND "quantity" > 0
        AND "unit_price_paise" BETWEEN 1 AND 100000000
        AND LENGTH(BTRIM("title")) > 0
    );

ALTER TABLE "mock_refunds"
    ADD CONSTRAINT "mock_refunds_amount_bounds" CHECK ("amount_paise" BETWEEN 1 AND 100000000);
