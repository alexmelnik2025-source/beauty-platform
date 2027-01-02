-- CreateEnum
CREATE TYPE "skill" AS ENUM ('curly_hair', 'long_hair', 'fade', 'beard_styling', 'kids', 'blonde', 'grey_coverage', 'nail_art', 'sensitive_skin');

-- CreateEnum
CREATE TYPE "search_alert_status" AS ENUM ('waiting', 'notified', 'cancelled');

-- AlterTable
ALTER TABLE "staff_member" ADD COLUMN     "skills" "skill"[] DEFAULT ARRAY[]::"skill"[];

-- CreateTable
CREATE TABLE "client_favorite_staff" (
    "person_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_favorite_staff_pkey" PRIMARY KEY ("person_id","staff_id")
);

-- CreateTable
CREATE TABLE "search_alert" (
    "id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "conditions" JSONB NOT NULL,
    "date" DATE NOT NULL,
    "locale" "locale" NOT NULL DEFAULT 'pl',
    "status" "search_alert_status" NOT NULL DEFAULT 'waiting',
    "checked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "notified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "search_alert_offer" (
    "alert_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,

    CONSTRAINT "search_alert_offer_pkey" PRIMARY KEY ("alert_id","staff_id","service_id")
);

-- CreateIndex
CREATE INDEX "client_favorite_staff_staff_id_idx" ON "client_favorite_staff"("staff_id");

-- CreateIndex
CREATE INDEX "search_alert_person_id_idx" ON "search_alert"("person_id");

-- CreateIndex
CREATE INDEX "search_alert_status_checked_at_idx" ON "search_alert"("status", "checked_at");

-- CreateIndex
CREATE INDEX "search_alert_expires_at_idx" ON "search_alert"("expires_at");

-- CreateIndex
CREATE INDEX "search_alert_offer_staff_id_idx" ON "search_alert_offer"("staff_id");

-- CreateIndex
CREATE INDEX "search_alert_offer_service_id_idx" ON "search_alert_offer"("service_id");

-- CreateIndex
CREATE INDEX "location_latitude_longitude_idx" ON "location"("latitude", "longitude");

-- AddForeignKey
ALTER TABLE "client_favorite_staff" ADD CONSTRAINT "client_favorite_staff_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_favorite_staff" ADD CONSTRAINT "client_favorite_staff_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff_member"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "search_alert" ADD CONSTRAINT "search_alert_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "search_alert_offer" ADD CONSTRAINT "search_alert_offer_alert_id_fkey" FOREIGN KEY ("alert_id") REFERENCES "search_alert"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "search_alert_offer" ADD CONSTRAINT "search_alert_offer_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff_member"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "search_alert_offer" ADD CONSTRAINT "search_alert_offer_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

