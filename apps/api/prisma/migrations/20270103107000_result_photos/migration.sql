ALTER TABLE "appointment" ADD COLUMN "result_photos_revoked_at" TIMESTAMPTZ(3);

CREATE TABLE "result_photo" (
    "id" UUID PRIMARY KEY,
    "appointment_id" UUID NOT NULL REFERENCES "appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "customer_id" UUID NOT NULL REFERENCES "customer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "label" TEXT NOT NULL CHECK ("label" IN ('before', 'after')),
    "created_by_id" UUID NOT NULL,
    "consent_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "request_key" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "data" BYTEA NOT NULL
);

CREATE UNIQUE INDEX "result_photo_appointment_id_request_key_key" ON "result_photo"("appointment_id", "request_key");
CREATE INDEX "result_photo_customer_id_idx" ON "result_photo"("customer_id");
