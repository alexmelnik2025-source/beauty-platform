-- AlterTable
ALTER TABLE "product_reservation" ADD COLUMN     "recommended_by_id" UUID;

-- AlterTable
ALTER TABLE "product_sale" ADD COLUMN     "sale_staff_id" UUID,
ADD COLUMN     "without_staff" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "product_reservation_recommended_by_id_idx" ON "product_reservation"("recommended_by_id");

-- CreateIndex
CREATE INDEX "product_sale_sale_staff_id_idx" ON "product_sale"("sale_staff_id");

-- AddForeignKey
ALTER TABLE "product_sale" ADD CONSTRAINT "product_sale_sale_staff_id_fkey" FOREIGN KEY ("sale_staff_id") REFERENCES "staff_member"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_reservation" ADD CONSTRAINT "product_reservation_recommended_by_id_fkey" FOREIGN KEY ("recommended_by_id") REFERENCES "staff_member"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- A shop order cannot earn a commission. An explicit opt-out cannot name a specialist.
ALTER TABLE "product_sale" ADD CONSTRAINT "product_sale_staff_check"
  CHECK ("sale_staff_id" IS NULL OR ("appointment_id" IS NOT NULL AND NOT "without_staff"));
