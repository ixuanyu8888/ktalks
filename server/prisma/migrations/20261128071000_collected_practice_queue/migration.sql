ALTER TABLE "UserChunk"
  ADD COLUMN "practiceQueueKind" TEXT,
  ADD COLUMN "practiceQueuedAt" TIMESTAMP(3),
  ADD COLUMN "practiceDoneAt" TIMESTAMP(3);

UPDATE "UserChunk" AS uc
SET "practiceQueueKind" = CASE
      WHEN c."category" = '对话回复' OR LEFT(c."id", 10) = 'chk_reply_'
      THEN 'SENTENCE' ELSE 'WORD' END,
    "practiceQueuedAt" = COALESCE(uc."reservedAt", uc."createdAt")
FROM "Chunk" AS c
WHERE c."id" = uc."chunkId"
  AND uc."uiState" = 'RESERVE'
  AND uc."sourceType" IN ('CHAT', 'EVA', 'READING', 'SENTENCE');

CREATE INDEX "UserChunk_userId_practiceQueueKind_practiceQueuedAt_idx"
  ON "UserChunk"("userId", "practiceQueueKind", "practiceQueuedAt");
