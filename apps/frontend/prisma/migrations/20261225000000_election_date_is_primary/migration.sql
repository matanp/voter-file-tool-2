-- Designating petitions may name only a primary. New York's state and local
-- primaries are in June, so existing June dates start as primaries; an Admin
-- marks any other (a presidential primary in spring) and unmarks a June
-- special election on the Election Config page.
ALTER TABLE "ElectionDate" ADD COLUMN "isPrimary" BOOLEAN NOT NULL DEFAULT false;

UPDATE "ElectionDate" SET "isPrimary" = true WHERE EXTRACT(MONTH FROM "date") = 6;

ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'ELECTION_DATE_UPDATED';
