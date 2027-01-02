-- A salon's ban on online booking outlives the client's own deletion of the account: a keyed mark
-- of the e-mail, the kind of ban and the day. Nothing here leads to the person or the old card.
CREATE TABLE "booking_ban" (
    "organization_id" UUID NOT NULL,
    "mark" CHAR(64) NOT NULL,
    "rule" "customer_guard_rule" NOT NULL,
    "since" DATE NOT NULL,

    CONSTRAINT "booking_ban_pkey" PRIMARY KEY ("organization_id","mark")
);

CREATE INDEX "booking_ban_since_idx" ON "booking_ban"("since");

ALTER TABLE "booking_ban" ADD CONSTRAINT "booking_ban_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
