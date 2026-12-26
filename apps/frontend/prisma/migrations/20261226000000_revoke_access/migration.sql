ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PRIVILEGE_CHANGED';

-- Sessions now last 7 days without a visit. Auth.js never shortens one that was given 30.
UPDATE "Session"
SET "expires" = LEAST("expires", (NOW() AT TIME ZONE 'UTC') + INTERVAL '7 days');
