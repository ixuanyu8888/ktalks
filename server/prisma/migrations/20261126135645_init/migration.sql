-- CreateEnum
CREATE TYPE "FocusCircle" AS ENUM ('TRADE', 'LIFE', 'SOCIAL');

-- CreateEnum
CREATE TYPE "Accent" AS ENUM ('US', 'UK');

-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('MALE', 'FEMALE');

-- CreateEnum
CREATE TYPE "FriendKind" AS ENUM ('TEACHER', 'FRIEND', 'TEMP');

-- CreateEnum
CREATE TYPE "ThemePref" AS ENUM ('SYSTEM', 'LIGHT', 'DARK');

-- CreateEnum
CREATE TYPE "SpeakLevel" AS ENUM ('STUCK', 'STIFF', 'ZERO');

-- CreateEnum
CREATE TYPE "UiState" AS ENUM ('UNSEEN', 'RESERVE', 'MASTERED');

-- CreateEnum
CREATE TYPE "MemoryState" AS ENUM ('UNSEEN', 'RESERVE', 'MASTERED', 'DECAYING');

-- CreateEnum
CREATE TYPE "InputMode" AS ENUM ('VOICE', 'TEXT');

-- CreateEnum
CREATE TYPE "FsrsRating" AS ENUM ('AGAIN', 'HARD', 'GOOD', 'EASY');

-- CreateEnum
CREATE TYPE "LearnSource" AS ENUM ('ONBOARDING', 'DAILY_WORDS', 'SENTENCE', 'READING', 'CHAT', 'EVA');

-- CreateEnum
CREATE TYPE "WordRating" AS ENUM ('UNKNOWN', 'FUZZY', 'MASTERED');

-- CreateEnum
CREATE TYPE "ConversationStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "FirstRoundGrade" AS ENUM ('VOICE_SMOOTH', 'NEEDED_HELP');

-- CreateEnum
CREATE TYPE "MessageSender" AS ENUM ('USER', 'FRIEND', 'EVA', 'SYSTEM');

-- CreateEnum
CREATE TYPE "MessageType" AS ENUM ('TEXT', 'VOICE', 'SYSTEM_TIP', 'ARCHIVE_BAR');

-- CreateEnum
CREATE TYPE "HitLevel" AS ENUM ('LOCAL', 'SEMANTIC');

-- CreateEnum
CREATE TYPE "ProactiveKind" AS ENUM ('NEXT_DAY_FOLLOWUP', 'DIRECTOR_OUTREACH', 'TEMP_INQUIRY');

-- CreateEnum
CREATE TYPE "ProactiveStatus" AS ENUM ('SCHEDULED', 'DELIVERED', 'CANCELLED', 'SKIPPED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "phone" TEXT,
    "nickname" TEXT NOT NULL DEFAULT '开聊学员',
    "avatarInitial" TEXT NOT NULL DEFAULT '我',
    "focusCircle" "FocusCircle" NOT NULL DEFAULT 'TRADE',
    "speakLevel" "SpeakLevel",
    "reminderTime" TEXT NOT NULL DEFAULT '08:30',
    "dndEnabled" BOOLEAN NOT NULL DEFAULT true,
    "dndStart" TEXT NOT NULL DEFAULT '22:30',
    "dndEnd" TEXT NOT NULL DEFAULT '07:30',
    "theme" "ThemePref" NOT NULL DEFAULT 'SYSTEM',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Shanghai',
    "streakDays" INTEGER NOT NULL DEFAULT 0,
    "lastSpokeDate" DATE,
    "vipTier" INTEGER NOT NULL DEFAULT 0,
    "dailyQuota" INTEGER NOT NULL DEFAULT 30,
    "micPermissionAskedAt" TIMESTAMP(3),
    "micPermissionGranted" BOOLEAN,
    "firstSessionDoneAt" TIMESTAMP(3),
    "fullListUnlockAt" TIMESTAMP(3),
    "inviteCodeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InviteCode" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "note" TEXT,
    "maxUses" INTEGER NOT NULL DEFAULT 1,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InviteCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Chunk" (
    "id" TEXT NOT NULL,
    "canonicalForm" TEXT NOT NULL,
    "variants" TEXT[],
    "ipa" TEXT NOT NULL,
    "stress" TEXT,
    "zh" TEXT NOT NULL,
    "exampleEn" TEXT,
    "exampleZh" TEXT,
    "category" TEXT,
    "domainTags" TEXT[],
    "circle" "FocusCircle",
    "audioUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Chunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserChunk" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "chunkId" TEXT NOT NULL,
    "uiState" "UiState" NOT NULL DEFAULT 'UNSEEN',
    "memoryState" "MemoryState" NOT NULL DEFAULT 'UNSEEN',
    "difficultyD" DOUBLE PRECISION NOT NULL DEFAULT 5.0,
    "stabilityS" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "retrievabilityR" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "exposureCount" INTEGER NOT NULL DEFAULT 0,
    "activeUseCount" INTEGER NOT NULL DEFAULT 0,
    "voiceUseCount" INTEGER NOT NULL DEFAULT 0,
    "lastInputMode" "InputMode",
    "scaffoldAssisted" BOOLEAN NOT NULL DEFAULT false,
    "fadingStage" INTEGER NOT NULL DEFAULT 0,
    "recentAttempts" INTEGER NOT NULL DEFAULT 0,
    "sourceType" "LearnSource",
    "sourceLabel" TEXT,
    "firstSeenAt" TIMESTAMP(3),
    "reservedAt" TIMESTAMP(3),
    "masteredAt" TIMESTAMP(3),
    "voiceMasteredAt" TIMESTAMP(3),
    "lastReviewedAt" TIMESTAMP(3),
    "lastAttemptAt" TIMESTAMP(3),
    "decayAt" TIMESTAMP(3),
    "nextReviewAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChunkReviewLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "chunkId" TEXT NOT NULL,
    "source" "LearnSource" NOT NULL,
    "rating" "FsrsRating" NOT NULL,
    "inputMode" "InputMode",
    "scaffoldAssisted" BOOLEAN NOT NULL DEFAULT false,
    "conversationId" TEXT,
    "messageId" TEXT,
    "prevD" DOUBLE PRECISION,
    "prevS" DOUBLE PRECISION,
    "newD" DOUBLE PRECISION,
    "newS" DOUBLE PRECISION,
    "newR" DOUBLE PRECISION,
    "prevMemoryState" "MemoryState",
    "newMemoryState" "MemoryState",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChunkReviewLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Friend" (
    "id" TEXT NOT NULL,
    "kind" "FriendKind" NOT NULL DEFAULT 'FRIEND',
    "name" TEXT NOT NULL,
    "initial" TEXT NOT NULL,
    "roleLabel" TEXT NOT NULL,
    "circle" "FocusCircle",
    "accent" "Accent" NOT NULL,
    "gender" "Gender" NOT NULL,
    "personality" TEXT NOT NULL,
    "topics" TEXT[],
    "domainTags" TEXT[],
    "city" TEXT,
    "bio" TEXT,
    "voicePreset" TEXT NOT NULL,
    "systemPrompt" TEXT NOT NULL,
    "openerEn" TEXT NOT NULL,
    "openerZh" TEXT NOT NULL,
    "openerSec" INTEGER NOT NULL DEFAULT 4,
    "starterOptions" JSONB,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Friend_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CircleStarter" (
    "circle" "FocusCircle" NOT NULL,
    "chunkId" TEXT NOT NULL,
    "friendId" TEXT NOT NULL,
    "hintZh" TEXT NOT NULL,

    CONSTRAINT "CircleStarter_pkey" PRIMARY KEY ("circle")
);

-- CreateTable
CREATE TABLE "UserFriendState" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "friendId" TEXT NOT NULL,
    "lastOutreachAt" TIMESTAMP(3),
    "lastUserReplyAt" TIMESTAMP(3),
    "memorySummary" TEXT,

    CONSTRAINT "UserFriendState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "friendId" TEXT NOT NULL,
    "status" "ConversationStatus" NOT NULL DEFAULT 'ACTIVE',
    "isTemp" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "isFirstSession" BOOLEAN NOT NULL DEFAULT false,
    "subtitlesExpanded" BOOLEAN NOT NULL DEFAULT false,
    "noHelpStreak" INTEGER NOT NULL DEFAULT 0,
    "firstRoundGrade" "FirstRoundGrade",
    "speechRate" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "shortReplies" BOOLEAN NOT NULL DEFAULT false,
    "starterChunkId" TEXT,
    "roundCount" INTEGER NOT NULL DEFAULT 0,
    "evaReviewDueRound" INTEGER NOT NULL DEFAULT 6,
    "evaReviewedAt" TIMESTAMP(3),
    "unreadCount" INTEGER NOT NULL DEFAULT 0,
    "lastPreview" TEXT,
    "lastMessageAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversationTarget" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "chunkId" TEXT NOT NULL,
    "priority" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "hit" BOOLEAN NOT NULL DEFAULT false,
    "hitAt" TIMESTAMP(3),
    "highlightInHint" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "ConversationTarget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "sender" "MessageSender" NOT NULL,
    "type" "MessageType" NOT NULL,
    "textEn" TEXT,
    "textZh" TEXT,
    "audioUrl" TEXT,
    "durationSec" INTEGER,
    "speechRate" DOUBLE PRECISION,
    "inputMode" "InputMode",
    "usedCantSay" BOOLEAN NOT NULL DEFAULT false,
    "cantSayLevel" INTEGER,
    "scaffoldAssisted" BOOLEAN NOT NULL DEFAULT false,
    "blockedChinese" BOOLEAN NOT NULL DEFAULT false,
    "helpTapped" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageChunkHit" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "chunkId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "level" "HitLevel" NOT NULL,
    "inputMode" "InputMode" NOT NULL,
    "scaffoldAssisted" BOOLEAN NOT NULL DEFAULT false,
    "matchedText" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageChunkHit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvaReview" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "youSaid" TEXT NOT NULL,
    "nativeSays" TEXT NOT NULL,
    "comment" TEXT,
    "storySummary" VARCHAR(40),
    "rawJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EvaReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProactiveMessage" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "friendId" TEXT NOT NULL,
    "kind" "ProactiveKind" NOT NULL,
    "status" "ProactiveStatus" NOT NULL DEFAULT 'SCHEDULED',
    "basedOnSummary" TEXT,
    "messageEn" TEXT,
    "messageZh" TEXT,
    "targetChunkIds" TEXT[],
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "deliveredAt" TIMESTAMP(3),
    "skipReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProactiveMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyWord" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "order" INTEGER NOT NULL,
    "chunkId" TEXT NOT NULL,

    CONSTRAINT "DailyWord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserDailyWord" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dailyWordId" TEXT NOT NULL,
    "rating" "WordRating" NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserDailyWord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SentenceTrack" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "circle" "FocusCircle" NOT NULL,
    "friendId" TEXT NOT NULL,
    "totalLessons" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SentenceTrack_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SentenceLesson" (
    "id" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "lessonNo" INTEGER NOT NULL,
    "headline" TEXT NOT NULL,
    "meta" TEXT NOT NULL,
    "durationSec" INTEGER,
    "en" TEXT NOT NULL,
    "zh" TEXT NOT NULL,
    "skeleton" TEXT NOT NULL,
    "drills" JSONB NOT NULL,
    "audioUrl" TEXT,

    CONSTRAINT "SentenceLesson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SentenceLessonChunk" (
    "lessonId" TEXT NOT NULL,
    "chunkId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,

    CONSTRAINT "SentenceLessonChunk_pkey" PRIMARY KEY ("lessonId","chunkId")
);

-- CreateTable
CREATE TABLE "UserTrack" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "trackId" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "currentLessonNo" INTEGER NOT NULL DEFAULT 1,
    "drillsDone" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserTrack_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Reading" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "order" INTEGER NOT NULL,
    "num" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "durationMin" INTEGER NOT NULL,
    "enTitle" TEXT NOT NULL,
    "zhTitle" TEXT NOT NULL,
    "paragraphs" JSONB NOT NULL,
    "audioUrl" TEXT,

    CONSTRAINT "Reading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReadingChunk" (
    "readingId" TEXT NOT NULL,
    "chunkId" TEXT NOT NULL,

    CONSTRAINT "ReadingChunk_pkey" PRIMARY KEY ("readingId","chunkId")
);

-- CreateTable
CREATE TABLE "UserReading" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "readingId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserReading_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "InviteCode_code_key" ON "InviteCode"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Chunk_canonicalForm_key" ON "Chunk"("canonicalForm");

-- CreateIndex
CREATE INDEX "UserChunk_userId_uiState_idx" ON "UserChunk"("userId", "uiState");

-- CreateIndex
CREATE INDEX "UserChunk_userId_nextReviewAt_idx" ON "UserChunk"("userId", "nextReviewAt");

-- CreateIndex
CREATE UNIQUE INDEX "UserChunk_userId_chunkId_key" ON "UserChunk"("userId", "chunkId");

-- CreateIndex
CREATE INDEX "ChunkReviewLog_userId_createdAt_idx" ON "ChunkReviewLog"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "UserFriendState_userId_friendId_key" ON "UserFriendState"("userId", "friendId");

-- CreateIndex
CREATE INDEX "Conversation_userId_status_lastMessageAt_idx" ON "Conversation"("userId", "status", "lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "ConversationTarget_conversationId_chunkId_key" ON "ConversationTarget"("conversationId", "chunkId");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_idx" ON "Message"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "ProactiveMessage_userId_scheduledAt_idx" ON "ProactiveMessage"("userId", "scheduledAt");

-- CreateIndex
CREATE UNIQUE INDEX "DailyWord_date_order_key" ON "DailyWord"("date", "order");

-- CreateIndex
CREATE UNIQUE INDEX "UserDailyWord_userId_dailyWordId_key" ON "UserDailyWord"("userId", "dailyWordId");

-- CreateIndex
CREATE UNIQUE INDEX "SentenceLesson_trackId_lessonNo_key" ON "SentenceLesson"("trackId", "lessonNo");

-- CreateIndex
CREATE UNIQUE INDEX "UserTrack_userId_trackId_key" ON "UserTrack"("userId", "trackId");

-- CreateIndex
CREATE UNIQUE INDEX "Reading_date_order_key" ON "Reading"("date", "order");

-- CreateIndex
CREATE UNIQUE INDEX "UserReading_userId_readingId_key" ON "UserReading"("userId", "readingId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_inviteCodeId_fkey" FOREIGN KEY ("inviteCodeId") REFERENCES "InviteCode"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserChunk" ADD CONSTRAINT "UserChunk_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserChunk" ADD CONSTRAINT "UserChunk_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "Chunk"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChunkReviewLog" ADD CONSTRAINT "ChunkReviewLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChunkReviewLog" ADD CONSTRAINT "ChunkReviewLog_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "Chunk"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CircleStarter" ADD CONSTRAINT "CircleStarter_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "Chunk"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CircleStarter" ADD CONSTRAINT "CircleStarter_friendId_fkey" FOREIGN KEY ("friendId") REFERENCES "Friend"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserFriendState" ADD CONSTRAINT "UserFriendState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserFriendState" ADD CONSTRAINT "UserFriendState_friendId_fkey" FOREIGN KEY ("friendId") REFERENCES "Friend"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_friendId_fkey" FOREIGN KEY ("friendId") REFERENCES "Friend"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationTarget" ADD CONSTRAINT "ConversationTarget_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationTarget" ADD CONSTRAINT "ConversationTarget_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "Chunk"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageChunkHit" ADD CONSTRAINT "MessageChunkHit_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageChunkHit" ADD CONSTRAINT "MessageChunkHit_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "Chunk"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageChunkHit" ADD CONSTRAINT "MessageChunkHit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvaReview" ADD CONSTRAINT "EvaReview_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvaReview" ADD CONSTRAINT "EvaReview_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProactiveMessage" ADD CONSTRAINT "ProactiveMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProactiveMessage" ADD CONSTRAINT "ProactiveMessage_friendId_fkey" FOREIGN KEY ("friendId") REFERENCES "Friend"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyWord" ADD CONSTRAINT "DailyWord_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "Chunk"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserDailyWord" ADD CONSTRAINT "UserDailyWord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserDailyWord" ADD CONSTRAINT "UserDailyWord_dailyWordId_fkey" FOREIGN KEY ("dailyWordId") REFERENCES "DailyWord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SentenceTrack" ADD CONSTRAINT "SentenceTrack_friendId_fkey" FOREIGN KEY ("friendId") REFERENCES "Friend"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SentenceLesson" ADD CONSTRAINT "SentenceLesson_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "SentenceTrack"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SentenceLessonChunk" ADD CONSTRAINT "SentenceLessonChunk_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "SentenceLesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SentenceLessonChunk" ADD CONSTRAINT "SentenceLessonChunk_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "Chunk"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserTrack" ADD CONSTRAINT "UserTrack_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserTrack" ADD CONSTRAINT "UserTrack_trackId_fkey" FOREIGN KEY ("trackId") REFERENCES "SentenceTrack"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReadingChunk" ADD CONSTRAINT "ReadingChunk_readingId_fkey" FOREIGN KEY ("readingId") REFERENCES "Reading"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReadingChunk" ADD CONSTRAINT "ReadingChunk_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "Chunk"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserReading" ADD CONSTRAINT "UserReading_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserReading" ADD CONSTRAINT "UserReading_readingId_fkey" FOREIGN KEY ("readingId") REFERENCES "Reading"("id") ON DELETE CASCADE ON UPDATE CASCADE;
