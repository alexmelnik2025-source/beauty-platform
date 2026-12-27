-- What the staff noted about the payment of a visit. Never shown to the client.
ALTER TABLE "appointment" ADD COLUMN "payment_note" VARCHAR(300);
