-- Lithuanian, German, French, Spanish, Italian and European Portuguese (owner 01.01.2027).
-- Additive only. PostgreSQL forbids using a new enum value in the transaction that adds it,
-- so nothing here (and no later statement of this file) may read or write these values.
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'lt';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'de';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'fr';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'es';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'it';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'pt';
