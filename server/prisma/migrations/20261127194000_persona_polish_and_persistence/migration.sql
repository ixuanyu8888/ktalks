-- AlterTable
ALTER TABLE "User" ADD COLUMN "reminderEnabled" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Message" ADD COLUMN "inlineUpgrade" JSONB,
ADD COLUMN "linkingTip" JSONB;

-- AlterTable
ALTER TABLE "EvaReview" ADD COLUMN "recommendedPhrase" TEXT;
