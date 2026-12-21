BEGIN;

-- CreateEnum
CREATE TYPE "seller_status" AS ENUM ('draft');

-- CreateTable
CREATE TABLE "seller" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "status" "seller_status" NOT NULL DEFAULT 'draft',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "seller_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seller_location" (
    "organization_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,

    CONSTRAINT "seller_location_pkey" PRIMARY KEY ("seller_id","location_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "seller_organization_id_id_key" ON "seller"("organization_id", "id");

-- CreateIndex
CREATE INDEX "seller_location_location_id_idx" ON "seller_location"("location_id");

-- CreateIndex
CREATE UNIQUE INDEX "location_organization_id_id_key" ON "location"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "seller" ADD CONSTRAINT "seller_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seller_location" ADD CONSTRAINT "seller_location_organization_id_seller_id_fkey" FOREIGN KEY ("organization_id", "seller_id") REFERENCES "seller"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "seller_location" ADD CONSTRAINT "seller_location_organization_id_location_id_fkey" FOREIGN KEY ("organization_id", "location_id") REFERENCES "location"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- One draft per source location, regardless of booking, stock or publication flags.
-- Preserve existing links when repeating the data transfer.
WITH sources AS (
    SELECT gen_random_uuid() AS seller_id, l.organization_id, l.id AS location_id, l.name
    FROM location l
    WHERE EXISTS (SELECT 1 FROM product p WHERE p.location_id = l.id)
      AND NOT EXISTS (SELECT 1 FROM seller_location sl WHERE sl.location_id = l.id)
), drafts AS (
    INSERT INTO seller (id, organization_id, name, updated_at)
    SELECT seller_id, organization_id, name, CURRENT_TIMESTAMP FROM sources
    RETURNING id
)
INSERT INTO seller_location (organization_id, seller_id, location_id)
SELECT s.organization_id, s.seller_id, s.location_id
FROM sources s JOIN drafts d ON d.id = s.seller_id;

COMMIT;
