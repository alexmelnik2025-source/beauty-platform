-- AlterTable
ALTER TABLE "notification_outbox" ADD COLUMN     "pushed_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "client_push_device" (
    "id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "locale" "locale",
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_success_at" TIMESTAMPTZ(3),

    CONSTRAINT "client_push_device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_push_ticket" (
    "id" TEXT NOT NULL,
    "device_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_push_ticket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_push_device_token_key" ON "client_push_device"("token");

-- CreateIndex
CREATE INDEX "client_push_device_person_id_idx" ON "client_push_device"("person_id");

-- CreateIndex
CREATE INDEX "client_push_device_session_id_idx" ON "client_push_device"("session_id");

-- CreateIndex
CREATE INDEX "client_push_ticket_created_at_idx" ON "client_push_ticket"("created_at");

-- AddForeignKey
ALTER TABLE "client_push_device" ADD CONSTRAINT "client_push_device_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_push_device" ADD CONSTRAINT "client_push_device_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "client_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_push_ticket" ADD CONSTRAINT "client_push_ticket_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "client_push_device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

