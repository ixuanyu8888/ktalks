-- AlterTable
ALTER TABLE "User" ADD COLUMN "reminderTimes" TEXT[] NOT NULL DEFAULT ARRAY['08:30']::TEXT[];

-- Backfill existing users so their previous single reminderTime is preserved
UPDATE "User"
SET "reminderTimes" = ARRAY["reminderTime"]
WHERE "reminderTime" IS NOT NULL AND "reminderTime" <> '';
