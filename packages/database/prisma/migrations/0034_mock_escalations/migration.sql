CREATE TABLE "mock_escalations" (
    "id" VARCHAR(32) NOT NULL,
    "customer_id" VARCHAR(64) NOT NULL,
    "session_id" UUID NOT NULL,
    "order_id" VARCHAR(32),
    "reason" VARCHAR(32) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mock_escalations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mock_escalations_order_id_fkey"
      FOREIGN KEY ("order_id") REFERENCES "mock_orders"("id")
      ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "mock_escalations_reason_check"
      CHECK ("reason" IN ('manual_review', 'customer_request', 'insufficient_information'))
);

CREATE UNIQUE INDEX "mock_escalations_customer_id_session_id_key"
  ON "mock_escalations"("customer_id", "session_id");
