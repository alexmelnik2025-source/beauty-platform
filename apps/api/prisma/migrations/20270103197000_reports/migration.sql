-- CreateEnum
CREATE TYPE "content_case_status" AS ENUM ('open', 'kept', 'hidden', 'answered', 'closed');

-- AlterTable
ALTER TABLE "content_report" ADD COLUMN     "reporter_user_id" UUID,
ADD COLUMN     "review_id" UUID;

-- AlterTable
ALTER TABLE "visit_review" ADD COLUMN     "hidden_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "content_case" (
    "id" UUID NOT NULL,
    "photo_id" UUID,
    "review_id" UUID,
    "status" "content_case_status" NOT NULL DEFAULT 'open',
    "reason" "report_reason",
    "note" VARCHAR(500),
    "decided_at" TIMESTAMPTZ(3),
    "notified_at" TIMESTAMPTZ(3),
    "answer_until" TIMESTAMPTZ(3),
    "answer" VARCHAR(500),
    "answered_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "content_case_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "content_case_photo_id_key" ON "content_case"("photo_id");

-- CreateIndex
CREATE UNIQUE INDEX "content_case_review_id_key" ON "content_case"("review_id");

-- CreateIndex
CREATE INDEX "content_case_status_updated_at_idx" ON "content_case"("status", "updated_at");

-- CreateIndex
CREATE INDEX "content_report_reporter_user_id_created_at_idx" ON "content_report"("reporter_user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "content_report_review_id_reporter_person_id_key" ON "content_report"("review_id", "reporter_person_id");

-- CreateIndex
CREATE UNIQUE INDEX "content_report_review_id_reporter_user_id_key" ON "content_report"("review_id", "reporter_user_id");

-- AddForeignKey
ALTER TABLE "content_report" ADD CONSTRAINT "content_report_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "visit_review"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_report" ADD CONSTRAINT "content_report_reporter_user_id_fkey" FOREIGN KEY ("reporter_user_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_case" ADD CONSTRAINT "content_case_photo_id_fkey" FOREIGN KEY ("photo_id") REFERENCES "photo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_case" ADD CONSTRAINT "content_case_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "visit_review"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A case is about one thing.
ALTER TABLE "content_case" ADD CONSTRAINT "content_case_about_check" CHECK (num_nonnulls("photo_id", "review_id") = 1);

-- Complaints that came before this list.
INSERT INTO "content_case" ("id", "photo_id", "created_at", "updated_at")
SELECT gen_random_uuid(), "photo_id", MIN("created_at"), MAX("created_at")
FROM "content_report" WHERE "photo_id" IS NOT NULL GROUP BY "photo_id";
