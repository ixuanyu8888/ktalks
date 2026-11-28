-- CreateEnum
CREATE TYPE "PersonaType" AS ENUM ('DAILY_DOMESTIC', 'GENERAL_WORK', 'TRADE_GLOBAL', 'ABROAD_PREP');

-- CreateEnum
CREATE TYPE "InteractionMode" AS ENUM ('CASUAL', 'SCENARIO');

-- AlterEnum
ALTER TYPE "MessageType" ADD VALUE 'SCENE_BRIEF';

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "sceneBrief" JSONB;

-- AlterTable
ALTER TABLE "Friend" ADD COLUMN     "defaultSceneBrief" JSONB,
ADD COLUMN     "interactionMode" "InteractionMode" NOT NULL DEFAULT 'SCENARIO';

-- AlterTable
ALTER TABLE "ProactiveMessage" ADD COLUMN     "sceneBrief" JSONB;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "englishName" TEXT,
ADD COLUMN     "evaPersonaAskedAt" TIMESTAMP(3),
ADD COLUMN     "globalMemory" TEXT,
ADD COLUMN     "interests" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "personaBio" VARCHAR(160),
ADD COLUMN     "personaType" "PersonaType",
ADD COLUMN     "personaUpdatedAt" TIMESTAMP(3);
