CREATE TABLE "customer_view" (
    "id" UUID NOT NULL PRIMARY KEY,
    "organization_id" UUID NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "actor_user_id" UUID REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "customer_id" UUID REFERENCES "customer"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    "viewed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    -- Rolling ten minutes, even across clock boundaries and concurrent API workers.
    -- Use UTC for immutable timestamp arithmetic in the GiST index (btree_gist from init).
    CONSTRAINT "customer_view_no_overlap" EXCLUDE USING gist (
        "customer_id" WITH =,
        "actor_user_id" WITH =,
        tsrange("viewed_at" AT TIME ZONE 'UTC',
                ("viewed_at" AT TIME ZONE 'UTC') + interval '10 minutes', '[)') WITH &&
    ) WHERE ("customer_id" IS NOT NULL AND "actor_user_id" IS NOT NULL)
);

CREATE INDEX "customer_view_organization_id_viewed_at_id_idx" ON "customer_view"("organization_id", "viewed_at", "id");
CREATE INDEX "customer_view_viewed_at_idx" ON "customer_view"("viewed_at");
CREATE INDEX "customer_view_customer_id_idx" ON "customer_view"("customer_id");
