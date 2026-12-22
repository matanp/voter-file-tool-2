ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'VALUE_ALIAS_CREATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'VALUE_ALIAS_DELETED';

CREATE TABLE "VoterValueAlias" (
    "id" SERIAL NOT NULL,
    "field" TEXT NOT NULL,
    "variant" TEXT NOT NULL,
    "preferred" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VoterValueAlias_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "VoterValueAlias_variant_differs_from_preferred" CHECK ("variant" <> "preferred")
);

CREATE UNIQUE INDEX "VoterValueAlias_field_variant_key" ON "VoterValueAlias"("field", "variant");
