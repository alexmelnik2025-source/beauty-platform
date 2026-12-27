-- CreateTable
CREATE TABLE "market_basket" (
    "person_id" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "calculation_version" UUID,
    "calculation_hash" TEXT,
    "expires_at" TIMESTAMPTZ(3),
    "confirmed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "market_basket_pkey" PRIMARY KEY ("person_id")
);

-- CreateTable
CREATE TABLE "market_basket_item" (
    "person_id" UUID NOT NULL,
    "market_offer_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "salon_name" TEXT NOT NULL,
    "price_grosze" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_basket_item_pkey" PRIMARY KEY ("person_id","market_offer_id")
);

-- CreateTable
CREATE TABLE "market_basket_pickup" (
    "person_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "pickup_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "market_basket_pickup_pkey" PRIMARY KEY ("person_id","location_id")
);

-- CreateTable
CREATE TABLE "market_basket_merge" (
    "person_id" UUID NOT NULL,
    "merge_id" UUID NOT NULL,
    "request_hash" TEXT NOT NULL,
    "skipped" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_basket_merge_pkey" PRIMARY KEY ("person_id","merge_id")
);

-- AddForeignKey
ALTER TABLE "market_basket" ADD CONSTRAINT "market_basket_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_basket_item" ADD CONSTRAINT "market_basket_item_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "market_basket"("person_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_basket_pickup" ADD CONSTRAINT "market_basket_pickup_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "market_basket"("person_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_basket_merge" ADD CONSTRAINT "market_basket_merge_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "market_basket"("person_id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "market_basket_item"
  ADD CONSTRAINT "market_basket_item_quantity" CHECK ("quantity" BETWEEN 1 AND 999),
  ADD CONSTRAINT "market_basket_item_price" CHECK ("price_grosze" >= 0);
