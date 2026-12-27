-- Gift vouchers ordered in the client app and paid at the salon (owner 27.12.2026). Additive only.
-- An order is not a voucher: it has no code, and the voucher row appears only when it is paid, so
-- no list, report, export or balance check of vouchers can count an unpaid one.

CREATE TYPE "GiftVoucherOrderStatus" AS ENUM ('waiting', 'paid', 'cancelled', 'expired');

CREATE TABLE "gift_voucher_settings" (
    "location_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "presets_grosze" INTEGER[] NOT NULL DEFAULT ARRAY[10000, 20000, 30000, 40000]::INTEGER[],
    "min_grosze" INTEGER NOT NULL DEFAULT 5000,
    "max_grosze" INTEGER NOT NULL DEFAULT 200000,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gift_voucher_settings_pkey" PRIMARY KEY ("location_id"),
    CONSTRAINT "gift_voucher_settings_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Selling in the app is off until the owner switches it on; salons that already sell gift
-- vouchers start with it on.
INSERT INTO "gift_voucher_settings" ("location_id", "enabled")
SELECT DISTINCT "location_id", true FROM "gift_voucher" WHERE "cancelled_at" IS NULL;

CREATE TABLE "gift_voucher_order" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "person_id" UUID,
    "number" INTEGER NOT NULL,
    "status" "GiftVoucherOrderStatus" NOT NULL DEFAULT 'waiting',
    "amount_grosze" INTEGER NOT NULL,
    "buyer_name" TEXT NOT NULL,
    "gift" BOOLEAN NOT NULL,
    "gift_to" TEXT,
    "gift_message" TEXT,
    "gift_from" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "closed_at" TIMESTAMPTZ(3),
    "voucher_id" UUID,
    "claimed_at" TIMESTAMPTZ(3),

    CONSTRAINT "gift_voucher_order_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "gift_voucher_order_paid_check" CHECK ("voucher_id" IS NULL OR "status" = 'paid'),
    CONSTRAINT "gift_voucher_order_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "gift_voucher_order_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "gift_voucher_order_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "gift_voucher"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- One voucher, and so one payment, for an order.
CREATE UNIQUE INDEX "gift_voucher_order_voucher_id_key" ON "gift_voucher_order"("voucher_id");
CREATE INDEX "gift_voucher_order_location_id_status_created_at_idx" ON "gift_voucher_order"("location_id", "status", "created_at");
CREATE INDEX "gift_voucher_order_person_id_idx" ON "gift_voucher_order"("person_id");
CREATE INDEX "gift_voucher_order_status_expires_at_idx" ON "gift_voucher_order"("status", "expires_at");

-- The short number the client says at the till is unique among the salon's waiting orders.
CREATE UNIQUE INDEX "gift_voucher_order_waiting_number_key" ON "gift_voucher_order"("location_id", "number") WHERE "status" = 'waiting';
