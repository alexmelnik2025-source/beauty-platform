-- AlterTable
ALTER TABLE "appointment" ADD COLUMN     "example_work_id" UUID;

-- CreateIndex
CREATE INDEX "appointment_example_work_id_idx" ON "appointment"("example_work_id");

-- AddForeignKey
ALTER TABLE "appointment" ADD CONSTRAINT "appointment_example_work_id_fkey" FOREIGN KEY ("example_work_id") REFERENCES "invib_work"("id") ON DELETE SET NULL ON UPDATE CASCADE;

