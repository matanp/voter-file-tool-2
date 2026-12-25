-- Fails if a user already has two accounts with one provider. List them first:
--   SELECT "userId", "provider", count(*) FROM "Account" GROUP BY 1, 2 HAVING count(*) > 1;
CREATE UNIQUE INDEX "Account_userId_provider_key" ON "Account"("userId", "provider");
