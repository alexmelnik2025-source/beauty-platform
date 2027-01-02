-- CreateEnum
CREATE TYPE "platform_channel" AS ENUM ('booking', 'market', 'invib');

-- CreateEnum
CREATE TYPE "platform_action" AS ENUM ('stop', 'resume', 'reply');

-- CreateTable
CREATE TABLE "platform_access" (
    "location_id" UUID NOT NULL,
    "channel" "platform_channel" NOT NULL,
    "stopped" BOOLEAN NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "platform_access_pkey" PRIMARY KEY ("location_id","channel")
);

-- CreateTable
CREATE TABLE "platform_access_event" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "channel" "platform_channel" NOT NULL,
    "version" INTEGER NOT NULL,
    "action" "platform_action" NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_access_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_access_event_location_id_channel_version_action_key" ON "platform_access_event"("location_id", "channel", "version", "action");

-- AddForeignKey
ALTER TABLE "platform_access" ADD CONSTRAINT "platform_access_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_access_event" ADD CONSTRAINT "platform_access_event_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Even an accidental write through a different application path must not alter history.
CREATE FUNCTION reject_platform_access_event_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Platform access history is append-only';
END;
$$;

CREATE TRIGGER platform_access_event_append_only
BEFORE UPDATE OR DELETE ON platform_access_event
FOR EACH ROW EXECUTE FUNCTION reject_platform_access_event_change();
