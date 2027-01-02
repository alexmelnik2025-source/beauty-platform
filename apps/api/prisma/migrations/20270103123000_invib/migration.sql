-- CreateEnum
CREATE TYPE "photo_copy_kind" AS ENUM ('small', 'before');

-- CreateEnum
CREATE TYPE "invib_consent" AS ENUM ('draft', 'asked', 'given', 'refused', 'withdrawn');

-- CreateEnum
CREATE TYPE "report_reason" AS ENUM ('no_consent', 'not_own', 'offensive', 'false_content', 'spam', 'other');

-- AlterTable
ALTER TABLE "location" ADD COLUMN     "invib_review" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "photo" ADD COLUMN     "hidden_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "photo_copy" (
    "photo_id" UUID NOT NULL,
    "kind" "photo_copy_kind" NOT NULL,
    "content_type" TEXT NOT NULL,
    "data" BYTEA NOT NULL,

    CONSTRAINT "photo_copy_pkey" PRIMARY KEY ("photo_id","kind")
);

-- CreateTable
CREATE TABLE "invib_work" (
    "id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "photo_id" UUID,
    "person_id" UUID,
    "style" TEXT,
    "traits" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "consent" "invib_consent" NOT NULL DEFAULT 'draft',
    "consent_version" TEXT,
    "asked_at" TIMESTAMPTZ(3),
    "answered_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invib_work_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_report" (
    "id" UUID NOT NULL,
    "photo_id" UUID,
    "reporter_person_id" UUID,
    "reason" "report_reason" NOT NULL,
    "text" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_report_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invib_work_appointment_id_key" ON "invib_work"("appointment_id");

-- CreateIndex
CREATE UNIQUE INDEX "invib_work_photo_id_key" ON "invib_work"("photo_id");

-- CreateIndex
CREATE INDEX "invib_work_approved_at_id_idx" ON "invib_work"("approved_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "invib_work_location_id_idx" ON "invib_work"("location_id");

-- CreateIndex
CREATE INDEX "invib_work_staff_id_idx" ON "invib_work"("staff_id");

-- CreateIndex
CREATE INDEX "invib_work_person_id_idx" ON "invib_work"("person_id");

-- CreateIndex
CREATE INDEX "content_report_reporter_person_id_created_at_idx" ON "content_report"("reporter_person_id", "created_at");

-- CreateIndex
CREATE INDEX "content_report_created_at_idx" ON "content_report"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "content_report_photo_id_reporter_person_id_key" ON "content_report"("photo_id", "reporter_person_id");

-- AddForeignKey
ALTER TABLE "photo_copy" ADD CONSTRAINT "photo_copy_photo_id_fkey" FOREIGN KEY ("photo_id") REFERENCES "photo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invib_work" ADD CONSTRAINT "invib_work_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invib_work" ADD CONSTRAINT "invib_work_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invib_work" ADD CONSTRAINT "invib_work_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "staff_member"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invib_work" ADD CONSTRAINT "invib_work_photo_id_fkey" FOREIGN KEY ("photo_id") REFERENCES "photo"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invib_work" ADD CONSTRAINT "invib_work_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_report" ADD CONSTRAINT "content_report_photo_id_fkey" FOREIGN KEY ("photo_id") REFERENCES "photo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_report" ADD CONSTRAINT "content_report_reporter_person_id_fkey" FOREIGN KEY ("reporter_person_id") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

