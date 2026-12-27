-- AlterTable
ALTER TABLE "teams" ADD COLUMN     "contest_allocation_nanorupees" BIGINT,
ADD COLUMN     "contest_expires_at" TIMESTAMPTZ(6);
