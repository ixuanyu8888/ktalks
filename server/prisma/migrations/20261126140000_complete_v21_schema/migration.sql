BEGIN;
-- AlterTable
ALTER TABLE "EvaReview" ALTER COLUMN "storySummary" SET DATA TYPE VARCHAR(20);

-- AlterTable
ALTER TABLE "ProactiveMessage" ADD COLUMN     "localNotificationId" TEXT,
ADD COLUMN     "sourceReviewId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "ProactiveMessage_sourceReviewId_key" ON "ProactiveMessage"("sourceReviewId");

-- CreateIndex
CREATE INDEX "ProactiveMessage_userId_deliveredAt_idx" ON "ProactiveMessage"("userId", "deliveredAt");

-- AddForeignKey
ALTER TABLE "ChunkReviewLog" ADD CONSTRAINT "ChunkReviewLog_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChunkReviewLog" ADD CONSTRAINT "ChunkReviewLog_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_starterChunkId_fkey" FOREIGN KEY ("starterChunkId") REFERENCES "Chunk"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProactiveMessage" ADD CONSTRAINT "ProactiveMessage_sourceReviewId_fkey" FOREIGN KEY ("sourceReviewId") REFERENCES "EvaReview"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
