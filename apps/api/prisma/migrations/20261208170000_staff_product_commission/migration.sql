-- Owner's decision 08.12.2026: a specialist's separate "% from product sales", in tenths of a
-- percent like "commission_permille". 0 = no commission on products (nothing changes until set).
ALTER TABLE "staff_member" ADD COLUMN "product_commission_permille" INTEGER NOT NULL DEFAULT 0;
