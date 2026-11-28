-- CreateEnum
CREATE TYPE "ContentStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- AlterTable
ALTER TABLE "Chunk" ADD COLUMN     "exampleAudioUrl" TEXT,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'SEED',
ADD COLUMN     "status" "ContentStatus" NOT NULL DEFAULT 'PUBLISHED';

-- AlterTable
ALTER TABLE "Reading" ADD COLUMN     "circle" "FocusCircle",
ADD COLUMN     "sourceTitle" TEXT,
ADD COLUMN     "sourceType" TEXT NOT NULL DEFAULT 'CURATED',
ADD COLUMN     "sourceUrl" TEXT,
ADD COLUMN     "status" "ContentStatus" NOT NULL DEFAULT 'PUBLISHED';

-- AlterTable
ALTER TABLE "SentenceLesson" ADD COLUMN     "status" "ContentStatus" NOT NULL DEFAULT 'PUBLISHED';

-- CreateTable
CREATE TABLE "UserDailyPackItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "order" INTEGER NOT NULL,
    "chunkId" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "originHint" TEXT NOT NULL DEFAULT '今日高频词块',
    "originFriendId" TEXT,
    "rating" "WordRating",
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserDailyPackItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserDailyReadingItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "order" INTEGER NOT NULL,
    "readingId" TEXT NOT NULL,
    "slotType" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserDailyReadingItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentJobLog" (
    "id" TEXT NOT NULL,
    "jobType" TEXT NOT NULL,
    "targetDate" DATE,
    "status" TEXT NOT NULL,
    "createdCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "summary" TEXT,
    "details" JSONB,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ContentJobLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UserDailyPackItem_userId_date_idx" ON "UserDailyPackItem"("userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "UserDailyPackItem_userId_date_order_key" ON "UserDailyPackItem"("userId", "date", "order");

-- CreateIndex
CREATE UNIQUE INDEX "UserDailyPackItem_userId_date_chunkId_key" ON "UserDailyPackItem"("userId", "date", "chunkId");

-- CreateIndex
CREATE INDEX "UserDailyReadingItem_userId_date_idx" ON "UserDailyReadingItem"("userId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "UserDailyReadingItem_userId_date_order_key" ON "UserDailyReadingItem"("userId", "date", "order");

-- CreateIndex
CREATE UNIQUE INDEX "UserDailyReadingItem_userId_date_readingId_key" ON "UserDailyReadingItem"("userId", "date", "readingId");

-- CreateIndex
CREATE INDEX "ContentJobLog_jobType_startedAt_idx" ON "ContentJobLog"("jobType", "startedAt");

-- AddForeignKey
ALTER TABLE "UserDailyPackItem" ADD CONSTRAINT "UserDailyPackItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserDailyPackItem" ADD CONSTRAINT "UserDailyPackItem_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "Chunk"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserDailyReadingItem" ADD CONSTRAINT "UserDailyReadingItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserDailyReadingItem" ADD CONSTRAINT "UserDailyReadingItem_readingId_fkey" FOREIGN KEY ("readingId") REFERENCES "Reading"("id") ON DELETE CASCADE ON UPDATE CASCADE;
