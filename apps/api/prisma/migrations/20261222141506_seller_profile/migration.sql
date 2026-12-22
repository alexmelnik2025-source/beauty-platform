BEGIN;

-- CreateEnum
CREATE TYPE "seller_type" AS ENUM ('salon', 'barbershop', 'independent', 'online_store', 'distributor', 'manufacturer', 'brand_store');

-- AlterEnum
ALTER TYPE "seller_status" ADD VALUE 'pending';
ALTER TYPE "seller_status" ADD VALUE 'needs_data';
ALTER TYPE "seller_status" ADD VALUE 'verified';
ALTER TYPE "seller_status" ADD VALUE 'rejected';
ALTER TYPE "seller_status" ADD VALUE 'blocked';

-- CreateTable
CREATE TABLE "seller_profile" (
    "seller_id" UUID NOT NULL,
    "seller_type" "seller_type" NOT NULL,
    "legal_name" TEXT NOT NULL,
    "registration_number" TEXT NOT NULL,
    "registration_country" CHAR(2) NOT NULL,
    "legal_address" TEXT NOT NULL,
    "vat_id" TEXT,
    "tax_status" TEXT NOT NULL,
    "representative" TEXT NOT NULL,
    "contact_email" TEXT NOT NULL,
    "contact_phone" TEXT NOT NULL,
    "return_address" TEXT NOT NULL,
    "return_country" CHAR(2) NOT NULL,
    "agreement_version" TEXT NOT NULL,
    "accepted_by" UUID NOT NULL,
    "accepted_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "seller_profile_pkey" PRIMARY KEY ("seller_id")
);

-- CreateTable
CREATE TABLE "seller_country" (
    "seller_id" UUID NOT NULL,
    "country_code" CHAR(2) NOT NULL,

    CONSTRAINT "seller_country_pkey" PRIMARY KEY ("seller_id","country_code")
);

-- AddForeignKey
ALTER TABLE "seller_profile" ADD CONSTRAINT "seller_profile_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "seller"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seller_profile" ADD CONSTRAINT "seller_profile_registration_country_fkey" FOREIGN KEY ("registration_country") REFERENCES "country"("iso2") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seller_profile" ADD CONSTRAINT "seller_profile_return_country_fkey" FOREIGN KEY ("return_country") REFERENCES "country"("iso2") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seller_country" ADD CONSTRAINT "seller_country_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "seller"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seller_country" ADD CONSTRAINT "seller_country_country_code_fkey" FOREIGN KEY ("country_code") REFERENCES "country"("iso2") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
