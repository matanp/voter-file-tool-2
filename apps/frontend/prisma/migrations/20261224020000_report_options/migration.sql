-- AlterTable
ALTER TABLE "Report" ADD COLUMN     "attempt" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "options" JSONB;
