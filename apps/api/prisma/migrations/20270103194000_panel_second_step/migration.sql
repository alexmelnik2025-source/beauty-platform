-- N94: second step of the platform administrators. New tables only.
-- CreateTable
CREATE TABLE "panel_access" (
    "user_id" UUID NOT NULL,
    "app_secret" TEXT,
    "app_last_step" INTEGER NOT NULL DEFAULT 0,
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "panel_access_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "panel_passkey" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "credential_id" TEXT NOT NULL,
    "public_key" BYTEA NOT NULL,
    "counter" BIGINT NOT NULL DEFAULT 0,
    "transports" TEXT[],
    "name" VARCHAR(60) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ(3),

    CONSTRAINT "panel_passkey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "panel_backup_code" (
    "code_hash" TEXT NOT NULL,
    "user_id" UUID NOT NULL,

    CONSTRAINT "panel_backup_code_pkey" PRIMARY KEY ("code_hash")
);

-- CreateTable
CREATE TABLE "panel_session" (
    "session_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "confirmed_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "panel_session_pkey" PRIMARY KEY ("session_id")
);

-- CreateTable
CREATE TABLE "panel_challenge" (
    "session_id" UUID NOT NULL,
    "purpose" VARCHAR(20) NOT NULL,
    "value" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "panel_challenge_pkey" PRIMARY KEY ("session_id","purpose")
);

-- CreateIndex
CREATE UNIQUE INDEX "panel_passkey_credential_id_key" ON "panel_passkey"("credential_id");

-- CreateIndex
CREATE INDEX "panel_passkey_user_id_idx" ON "panel_passkey"("user_id");

-- CreateIndex
CREATE INDEX "panel_backup_code_user_id_idx" ON "panel_backup_code"("user_id");

-- AddForeignKey
ALTER TABLE "panel_access" ADD CONSTRAINT "panel_access_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "panel_passkey" ADD CONSTRAINT "panel_passkey_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "panel_access"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "panel_backup_code" ADD CONSTRAINT "panel_backup_code_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "panel_access"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "panel_session" ADD CONSTRAINT "panel_session_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "panel_challenge" ADD CONSTRAINT "panel_challenge_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
