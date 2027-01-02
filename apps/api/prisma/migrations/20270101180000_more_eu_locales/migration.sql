-- The other languages of the European Union (owner 01.01.2027): Latvian, Estonian, Czech, Slovak, Dutch, Romanian, Bulgarian, Croatian, Slovenian, Danish, Swedish, Finnish, Greek, Hungarian.
-- Additive only. PostgreSQL forbids using a new enum value in the transaction that adds it,
-- so nothing here (and no later statement of this file) may read or write these values.
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'lv';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'et';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'cs';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'sk';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'nl';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'ro';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'bg';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'hr';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'sl';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'da';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'sv';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'fi';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'el';
ALTER TYPE "locale" ADD VALUE IF NOT EXISTS 'hu';
