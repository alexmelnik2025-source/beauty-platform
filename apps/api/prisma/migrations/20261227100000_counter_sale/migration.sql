-- Additive: existing visit and order sales keep their rows as they are.

-- AlterTable
ALTER TABLE "product_sale" ADD COLUMN     "counter_sale_id" UUID;

-- CreateTable
CREATE TABLE "counter_sale" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "payment_method" "payment_method" NOT NULL,
    "customer_id" UUID,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_user_id" UUID,

    CONSTRAINT "counter_sale_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "counter_sale_location_id_created_at_idx" ON "counter_sale"("location_id", "created_at");

-- CreateIndex
CREATE INDEX "counter_sale_customer_id_idx" ON "counter_sale"("customer_id");

-- CreateIndex
CREATE INDEX "product_sale_counter_sale_id_idx" ON "product_sale"("counter_sale_id");

-- AddForeignKey
ALTER TABLE "product_sale" ADD CONSTRAINT "product_sale_counter_sale_id_fkey" FOREIGN KEY ("counter_sale_id") REFERENCES "counter_sale"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "counter_sale" ADD CONSTRAINT "counter_sale_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "counter_sale" ADD CONSTRAINT "counter_sale_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A sale belongs to a visit or to the counter, never to both. A specialist may be credited for either.
ALTER TABLE "product_sale" DROP CONSTRAINT "product_sale_staff_check";
ALTER TABLE "product_sale" ADD CONSTRAINT "product_sale_staff_check"
  CHECK ("sale_staff_id" IS NULL OR (("appointment_id" IS NOT NULL OR "counter_sale_id" IS NOT NULL) AND NOT "without_staff"));
ALTER TABLE "product_sale" ADD CONSTRAINT "product_sale_counter_check"
  CHECK ("counter_sale_id" IS NULL OR "appointment_id" IS NULL);

-- Never link a client of another company, nor one whose data was erased.
CREATE FUNCTION check_counter_sale_customer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM customer c JOIN location l ON l.organization_id = c.organization_id
    WHERE c.id = NEW.customer_id AND l.id = NEW.location_id AND c.anonymized_at IS NULL
  ) THEN
    RAISE EXCEPTION 'The client does not belong to this salon' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER counter_sale_customer BEFORE INSERT OR UPDATE OF customer_id ON counter_sale
  FOR EACH ROW WHEN (NEW.customer_id IS NOT NULL) EXECUTE FUNCTION check_counter_sale_customer();
