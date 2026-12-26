-- CreateTable
CREATE TABLE "trace_records" (
    "event_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "team_id" VARCHAR(100),
    "kind" VARCHAR(20) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fingerprint" CHAR(64) NOT NULL,
    "event" JSONB NOT NULL,

    CONSTRAINT "trace_records_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "trace_rejections" (
    "stream" VARCHAR(200) NOT NULL,
    "message_id" VARCHAR(64) NOT NULL,
    "reason" VARCHAR(40) NOT NULL,
    "payload_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trace_rejections_pkey" PRIMARY KEY ("stream","message_id")
);

-- CreateIndex
CREATE INDEX "trace_records_request_id_occurred_at_idx" ON "trace_records"("request_id", "occurred_at");

-- CreateIndex
CREATE INDEX "trace_records_team_id_occurred_at_idx" ON "trace_records"("team_id", "occurred_at");

-- CreateIndex
CREATE INDEX "trace_records_kind_occurred_at_idx" ON "trace_records"("kind", "occurred_at");
