CREATE TYPE "mock_order_status" AS ENUM ('pending', 'delivered', 'cancelled');

CREATE TABLE "mock_orders" (
    "id" VARCHAR(32) NOT NULL,
    "customer_id" VARCHAR(64) NOT NULL,
    "status" "mock_order_status" NOT NULL,
    "total_paise" INTEGER NOT NULL,
    "placed_at" TIMESTAMPTZ(6) NOT NULL,
    "delivered_at" TIMESTAMPTZ(6),
    "cancelled_before_dispatch" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "mock_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "mock_order_items" (
    "order_id" VARCHAR(32) NOT NULL,
    "line_id" INTEGER NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price_paise" INTEGER NOT NULL,
    CONSTRAINT "mock_order_items_pkey" PRIMARY KEY ("order_id", "line_id")
);

CREATE TABLE "mock_refunds" (
    "id" VARCHAR(32) NOT NULL,
    "order_id" VARCHAR(32) NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mock_refunds_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mock_refunds_order_id_key" ON "mock_refunds"("order_id");

ALTER TABLE "mock_order_items"
    ADD CONSTRAINT "mock_order_items_order_id_fkey"
    FOREIGN KEY ("order_id") REFERENCES "mock_orders"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "mock_refunds"
    ADD CONSTRAINT "mock_refunds_order_id_fkey"
    FOREIGN KEY ("order_id") REFERENCES "mock_orders"("id")
    ON DELETE RESTRICT ON UPDATE NO ACTION;
