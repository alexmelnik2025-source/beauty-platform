-- «Napisz tylko do salonu» (owner, 28.11.2026): a review the client wrote only to the salon —
-- seen by its owners and managers only, never on the salon page or in the public stars.

-- AlterTable
ALTER TABLE "visit_review" ADD COLUMN     "is_private" BOOLEAN NOT NULL DEFAULT false;
