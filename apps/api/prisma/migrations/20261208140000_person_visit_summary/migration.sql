-- «Czym Cię stylizowaliśmy»: the client may turn off the list of products used at a visit.
ALTER TABLE "person" ADD COLUMN "receive_visit_summary" BOOLEAN NOT NULL DEFAULT true;
