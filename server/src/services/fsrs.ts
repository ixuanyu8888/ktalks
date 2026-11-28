import {
  FsrsRating,
  InputMode,
  LearnSource,
  MemoryState,
  UiState,
  type Chunk,
  type UserChunk,
} from '@prisma/client';
import { prisma } from '../db.js';
import { HttpError, startOfDayInTz } from '../lib/http.js';
import { ensureChunkInDictionary } from './chunkCapture.js';

const FSRS_FACTOR = 19 / 81;
const FSRS_DECAY = -0.5;
const REQUEST_RETENTION = 0.9;
const MS_PER_HOUR = 3600 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

// FSRS-4.5 核心默认权重（初期稳定度 w0..w3 与复习转移参数）
const INIT_STABILITY: Record<FsrsRating, number> = {
  AGAIN: 0.4,
  HARD: 1.0,
  GOOD: 2.5,
  EASY: 7.0,
};

const INIT_DIFFICULTY: Record<FsrsRating, number> = {
  AGAIN: 7.2,
  HARD: 6.0,
  GOOD: 4.8,
  EASY: 3.4,
};

const RATING_SCORE: Record<FsrsRating, number> = {
  AGAIN: 1,
  HARD: 2,
  GOOD: 3,
  EASY: 4,
};

const RATING_DELTA_D: Record<FsrsRating, number> = {
  AGAIN: 0.85,
  HARD: 0.4,
  GOOD: -0.15,
  EASY: -0.45,
};

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

/** 计算给定稳定性 S 与经过天数 t 下的预计可提取度 R ∈ [0, 1] */
export function computeRetrievability(stabilityS: number, elapsedDays: number): number {
  if (stabilityS <= 0) return 0;
  const t = Math.max(0, elapsedDays);
  return clamp(Math.pow(1 + FSRS_FACTOR * (t / stabilityS), FSRS_DECAY), 0, 1);
}

/** 根据目标记忆保留率（默认 90%）反推下次复习间隔天数 */
export function computeNextIntervalDays(stabilityS: number, requestRetention = REQUEST_RETENTION): number {
  if (stabilityS <= 0) return 0.1;
  const interval = (stabilityS / FSRS_FACTOR) * (Math.pow(requestRetention, 1 / FSRS_DECAY) - 1);
  return Math.max(0.08, Number(interval.toFixed(2)));
}

/** 单步 FSRS 状态转移：输出新的难度 D、稳定性 S、当前可提取度 R 及建议间隔天数 */
export function stepFsrs(
  prev: { difficultyD: number; stabilityS: number; hasHistory: boolean },
  rating: FsrsRating,
  elapsedDays: number,
): { difficultyD: number; stabilityS: number; retrievabilityR: number; intervalDays: number } {
  if (!prev.hasHistory || prev.stabilityS <= 0) {
    const newD = clamp(INIT_DIFFICULTY[rating], 1.0, 10.0);
    const newS = INIT_STABILITY[rating];
    return {
      difficultyD: Number(newD.toFixed(2)),
      stabilityS: Number(newS.toFixed(2)),
      retrievabilityR: 1.0,
      intervalDays: computeNextIntervalDays(newS),
    };
  }

  const r = computeRetrievability(prev.stabilityS, elapsedDays);
  // 均值回归 + 评分微调
  const rawD = prev.difficultyD + RATING_DELTA_D[rating];
  const newD = clamp(0.9 * rawD + 0.1 * INIT_DIFFICULTY.GOOD, 1.0, 10.0);

  let newS: number;
  if (rating === 'AGAIN') {
    newS = Math.max(0.4, prev.stabilityS * 0.35 * Math.pow(11 - newD, 0.1));
  } else {
    const hardPenalty = rating === 'HARD' ? 0.8 : 1.0;
    const easyBonus = rating === 'EASY' ? 1.45 : 1.0;
    const gain =
      1 +
      Math.exp(1.1) *
        (11 - newD) *
        Math.pow(Math.max(prev.stabilityS, 0.5), -0.2) *
        (Math.exp((1 - r) * 1.8) - 1) *
        hardPenalty *
        easyBonus *
        0.18;
    newS = clamp(prev.stabilityS * Math.max(1.05, gain), 0.5, 365);
  }

  return {
    difficultyD: Number(newD.toFixed(2)),
    stabilityS: Number(newS.toFixed(2)),
    retrievabilityR: Number(computeRetrievability(newS, 0).toFixed(3)),
    intervalDays: computeNextIntervalDays(newS),
  };
}

/** 48h 衰减到期同步：仅修改后台 memoryState 为 DECAYING，前台 uiState 保持 MASTERED */
export async function syncDecayingChunks(userId: string, now = new Date()): Promise<number> {
  const result = await prisma.userChunk.updateMany({
    where: {
      userId,
      memoryState: 'MASTERED',
      decayAt: { lte: now },
    },
    data: {
      memoryState: 'DECAYING',
    },
  });
  return result.count;
}

async function resolveChunk(
  chunkId?: string,
  canonicalForm?: string,
  options?: { source?: string },
): Promise<Chunk> {
  let chunk: Chunk | null = null;
  if (chunkId) {
    chunk = await prisma.chunk.findUnique({ where: { id: chunkId } });
  } else if (canonicalForm) {
    chunk = await prisma.chunk.findFirst({
      where: { canonicalForm: { equals: canonicalForm.trim(), mode: 'insensitive' } },
    });
    if (!chunk) {
      const ensured = await ensureChunkInDictionary(canonicalForm, {
        source: options?.source ?? 'USER_LOOKUP',
      });
      chunk = ensured?.chunk ?? null;
    }
  }
  if (!chunk) {
    throw new HttpError(404, 'CHUNK_NOT_FOUND', '未找到对应的英语短语词块');
  }
  return chunk;
}

/** 将短语收藏进入「生词笔记」浅黄储备中（若已掌握则保留荧光绿并增加曝光计数） */
export async function collectChunk(params: {
  userId: string;
  chunkId?: string;
  canonicalForm?: string;
  sourceType: LearnSource;
  sourceLabel?: string;
  practiceQueueKind?: 'WORD' | 'SENTENCE';
}): Promise<{ userChunk: UserChunk & { chunk: Chunk }; newlyReserved: boolean }> {
  const now = new Date();
  const chunk = await resolveChunk(params.chunkId, params.canonicalForm, {
    source: params.sourceType,
  });

  return prisma.$transaction(async (tx) => {
    const existing = await tx.userChunk.findUnique({
      where: { userId_chunkId: { userId: params.userId, chunkId: chunk.id } },
    });

    if (existing) {
      const keepMastered = existing.uiState === 'MASTERED';
      const nextUiState: UiState = keepMastered ? 'MASTERED' : 'RESERVE';
      const nextMemoryState: MemoryState = keepMastered ? existing.memoryState : 'RESERVE';
      const stabilityS = Math.max(existing.stabilityS, 1.0);
      const nextReviewAt = existing.nextReviewAt ?? new Date(now.getTime() + 2 * MS_PER_HOUR);
      const shouldQueue = params.practiceQueueKind && (
        !existing.practiceQueuedAt ||
        (params.practiceQueueKind === 'SENTENCE' && existing.practiceQueueKind === 'WORD')
      );

      const updated = await tx.userChunk.update({
        where: { id: existing.id },
        data: {
          uiState: nextUiState,
          memoryState: nextMemoryState,
          exposureCount: { increment: 1 },
          stabilityS,
          retrievabilityR: existing.retrievabilityR > 0 ? existing.retrievabilityR : 0.9,
          firstSeenAt: existing.firstSeenAt ?? now,
          reservedAt: existing.reservedAt ?? now,
          lastReviewedAt: existing.lastReviewedAt ?? now,
          nextReviewAt,
          sourceType: existing.sourceType ?? params.sourceType,
          sourceLabel: existing.sourceLabel ?? params.sourceLabel ?? null,
          ...(shouldQueue ? {
            practiceQueueKind: params.practiceQueueKind,
            practiceQueuedAt: now,
            practiceDoneAt: null,
          } : {}),
        },
        include: { chunk: true },
      });
      return { userChunk: updated, newlyReserved: existing.uiState === 'UNSEEN' };
    }

    // 首次进入储备：2 小时后进入导演引擎 2h~18h 黄金激活窗口
    const nextReviewAt = new Date(now.getTime() + 2 * MS_PER_HOUR);
    const created = await tx.userChunk.create({
      data: {
        userId: params.userId,
        chunkId: chunk.id,
        uiState: 'RESERVE',
        memoryState: 'RESERVE',
        difficultyD: 5.0,
        stabilityS: 1.0,
        retrievabilityR: 0.9,
        exposureCount: 1,
        sourceType: params.sourceType,
        sourceLabel: params.sourceLabel ?? null,
        ...(params.practiceQueueKind ? {
          practiceQueueKind: params.practiceQueueKind,
          practiceQueuedAt: now,
        } : {}),
        firstSeenAt: now,
        reservedAt: now,
        lastReviewedAt: now,
        nextReviewAt,
      },
      include: { chunk: true },
    });

    await tx.chunkReviewLog.create({
      data: {
        userId: params.userId,
        chunkId: chunk.id,
        source: params.sourceType,
        rating: 'HARD',
        prevD: 5.0,
        prevS: 0,
        newD: 5.0,
        newS: 1.0,
        newR: 0.9,
        prevMemoryState: 'UNSEEN',
        newMemoryState: 'RESERVE',
      },
    });

    return { userChunk: created, newlyReserved: true };
  });
}

/** 通用 FSRS 复习/状态更新（严格执行打字上限 Good、语音晋升等规则） */
export async function reviewChunk(params: {
  userId: string;
  chunkId: string;
  rating: FsrsRating;
  source: LearnSource;
  inputMode?: InputMode;
  scaffoldAssisted?: boolean;
  conversationId?: string;
  messageId?: string;
  sourceLabel?: string;
  finishPracticeQueue?: 'WORD' | 'SENTENCE';
}): Promise<UserChunk & { chunk: Chunk }> {
  const now = new Date();
  const chunk = await resolveChunk(params.chunkId);
  const scaffoldAssisted = params.scaffoldAssisted ?? false;

  // PRD 4.5 & 6.2：打字输入最高仅按 GOOD 记账，不计入真正开口晋升
  let effectiveRating: FsrsRating = params.rating;
  if (params.inputMode === 'TEXT' && effectiveRating === 'EASY') {
    effectiveRating = 'GOOD';
  }
  if (scaffoldAssisted && effectiveRating === 'EASY') {
    effectiveRating = 'GOOD';
  }

  return prisma.$transaction(async (tx) => {
    if (params.finishPracticeQueue) {
      const claimed = await tx.userChunk.updateMany({
        where: {
          userId: params.userId,
          chunkId: chunk.id,
          practiceQueueKind: params.finishPracticeQueue,
          practiceQueuedAt: { not: null },
          practiceDoneAt: null,
        },
        data: { practiceDoneAt: now },
      });
      if (!claimed.count) {
        const finished = await tx.userChunk.findFirst({
          where: { userId: params.userId, chunkId: chunk.id, practiceQueueKind: params.finishPracticeQueue, practiceDoneAt: { not: null } },
          include: { chunk: true },
        });
        if (!finished) throw new HttpError(404, 'PRACTICE_NOT_FOUND', '未找到这项学习任务');
        return finished;
      }
    }
    const existing = await tx.userChunk.findUnique({
      where: { userId_chunkId: { userId: params.userId, chunkId: chunk.id } },
    });

    const prevD = existing?.difficultyD ?? 5.0;
    const prevS = existing?.stabilityS ?? 0;
    const prevMemoryState: MemoryState = existing?.memoryState ?? 'UNSEEN';
    const lastAt = existing?.lastReviewedAt ?? existing?.reservedAt ?? existing?.firstSeenAt ?? now;
    const elapsedDays = Math.max(0, (now.getTime() - lastAt.getTime()) / MS_PER_DAY);

    const next = stepFsrs(
      { difficultyD: prevD, stabilityS: prevS, hasHistory: Boolean(existing && prevS > 0) },
      effectiveRating,
      elapsedDays,
    );

    const isMasteredRating = RATING_SCORE[effectiveRating] >= RATING_SCORE.GOOD;
    const isVoicePromotion =
      params.source === 'CHAT' &&
      params.inputMode === 'VOICE' &&
      !scaffoldAssisted &&
      isMasteredRating;

    let uiState: UiState = existing?.uiState ?? 'RESERVE';
    let memoryState: MemoryState = existing?.memoryState ?? 'RESERVE';
    let stabilityS = next.stabilityS;
    let fadingStage = existing?.fadingStage ?? 0;
    let decayAt: Date | null = existing?.decayAt ?? null;
    let nextReviewAt: Date;

    if (effectiveRating === 'AGAIN') {
      uiState = existing?.uiState === 'MASTERED' ? 'MASTERED' : 'RESERVE';
      memoryState = 'RESERVE';
      nextReviewAt = new Date(now.getTime() + 2 * MS_PER_HOUR);
    } else if (effectiveRating === 'HARD') {
      uiState = existing?.uiState === 'MASTERED' ? 'MASTERED' : 'RESERVE';
      memoryState = 'RESERVE';
      nextReviewAt = new Date(now.getTime() + Math.max(2, Math.round(next.intervalDays * 24)) * MS_PER_HOUR);
    } else if (isVoicePromotion || (params.source !== 'CHAT' && effectiveRating === 'EASY')) {
      uiState = 'MASTERED';
      memoryState = 'MASTERED';
      if (isVoicePromotion) {
        stabilityS = Math.max(next.stabilityS, 7.0);
        const isFirstVoiceMastery = (existing?.voiceUseCount ?? 0) === 0;
        if (isFirstVoiceMastery) {
          // 首次脱稿语音掌握：48h 后进入复考窗口，供导演引擎换好友复考
          nextReviewAt = new Date(now.getTime() + 48 * MS_PER_HOUR);
          decayAt = nextReviewAt;
        } else {
          const days = Math.max(7, Math.round(computeNextIntervalDays(stabilityS)));
          nextReviewAt = new Date(now.getTime() + days * MS_PER_DAY);
          decayAt = null;
        }
        fadingStage = Math.min(2, fadingStage + 1);
      } else {
        nextReviewAt = new Date(now.getTime() + Math.max(1, next.intervalDays) * MS_PER_DAY);
        decayAt = new Date(now.getTime() + 48 * MS_PER_HOUR);
      }
    } else {
      // GOOD（如打字命中 / 照念完整提词热身 / 单词点掌握）
      uiState = isMasteredRating ? 'MASTERED' : 'RESERVE';
      memoryState = isMasteredRating ? 'MASTERED' : 'RESERVE';
      if (params.source === 'CHAT' && (params.inputMode === 'TEXT' || scaffoldAssisted)) {
        // 热身命中：保持较短复考间隔（6h 复考、12h 隐形待激活），且撤去完整高亮只给半句脚手架
        stabilityS = clamp(next.stabilityS, 0.8, 1.8);
        nextReviewAt = new Date(now.getTime() + 6 * MS_PER_HOUR);
        decayAt = new Date(now.getTime() + 12 * MS_PER_HOUR);
        fadingStage = Math.max(fadingStage, 1);
      } else {
        nextReviewAt = new Date(now.getTime() + Math.max(0.5, next.intervalDays) * MS_PER_DAY);
      }
    }

    const commonData = {
      uiState,
      memoryState,
      difficultyD: next.difficultyD,
      stabilityS,
      retrievabilityR: next.retrievabilityR,
      lastInputMode: params.inputMode ?? existing?.lastInputMode ?? null,
      scaffoldAssisted,
      fadingStage,
      decayAt,
      nextReviewAt,
      lastReviewedAt: now,
      lastAttemptAt: params.source === 'CHAT' ? now : existing?.lastAttemptAt ?? null,
      firstSeenAt: existing?.firstSeenAt ?? now,
      reservedAt: existing?.reservedAt ?? (uiState === 'RESERVE' ? now : existing?.reservedAt ?? null),
      masteredAt: existing?.masteredAt ?? (uiState === 'MASTERED' ? now : null),
      voiceMasteredAt: existing?.voiceMasteredAt ?? (isVoicePromotion ? now : null),
      sourceType: existing?.sourceType ?? params.source,
      sourceLabel: existing?.sourceLabel ?? params.sourceLabel ?? null,
    };

    const updated = existing
      ? await tx.userChunk.update({
          where: { id: existing.id },
          data: {
            ...commonData,
            exposureCount: { increment: params.source === 'CHAT' ? 0 : 1 },
            activeUseCount: { increment: params.source === 'CHAT' ? 1 : 0 },
            voiceUseCount: { increment: isVoicePromotion ? 1 : 0 },
            recentAttempts: isVoicePromotion ? 0 : existing.recentAttempts,
          },
          include: { chunk: true },
        })
      : await tx.userChunk.create({
          data: {
            userId: params.userId,
            chunkId: chunk.id,
            ...commonData,
            exposureCount: params.source === 'CHAT' ? 0 : 1,
            activeUseCount: params.source === 'CHAT' ? 1 : 0,
            voiceUseCount: isVoicePromotion ? 1 : 0,
            recentAttempts: 0,
          },
          include: { chunk: true },
        });

    await tx.chunkReviewLog.create({
      data: {
        userId: params.userId,
        chunkId: chunk.id,
        source: params.source,
        rating: effectiveRating,
        inputMode: params.inputMode ?? null,
        scaffoldAssisted,
        conversationId: params.conversationId ?? null,
        messageId: params.messageId ?? null,
        prevD,
        prevS,
        newD: next.difficultyD,
        newS: stabilityS,
        newR: next.retrievabilityR,
        prevMemoryState,
        newMemoryState: memoryState,
      },
    });

    return updated;
  });
}

/** 实战对话中命中目标/笔记词块时的统一记账入口（区分语音裸说 vs 打字/照念） */
export async function applyChatChunkHit(params: {
  userId: string;
  chunkId: string;
  inputMode: InputMode;
  scaffoldAssisted: boolean;
  conversationId: string;
  messageId: string;
  friendName: string;
}): Promise<{ userChunk: UserChunk & { chunk: Chunk }; voicePromoted: boolean }> {
  const voiceNaked = params.inputMode === 'VOICE' && !params.scaffoldAssisted;
  const updated = await reviewChunk({
    userId: params.userId,
    chunkId: params.chunkId,
    rating: voiceNaked ? 'EASY' : 'GOOD',
    source: 'CHAT',
    inputMode: params.inputMode,
    scaffoldAssisted: params.scaffoldAssisted,
    conversationId: params.conversationId,
    messageId: params.messageId,
    sourceLabel: `实战验收 · ${params.friendName}`,
  });

  return {
    userChunk: updated,
    voicePromoted: voiceNaked,
  };
}

/**
 * 「生词笔记」统计接口 —— 严格落实 v2.1「只报喜不催债」原则
 * 严禁返回逾期数、欠复习数、待打卡惩罚等任何催促字段或文案。
 */
export async function getNotebookStats(userId: string) {
  await syncDecayingChunks(userId);
  const now = new Date();
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { streakDays: true, timezone: true },
  });
  const todayStart = startOfDayInTz(now, user?.timezone || 'Asia/Shanghai');
  const weekStart = new Date(todayStart.getTime() - 6 * MS_PER_DAY);

  const [masteredTotal, voiceMasteredTotal, reserveTotal, todayMasteredCount, weekMasteredCount] =
    await Promise.all([
      prisma.userChunk.count({ where: { userId, uiState: 'MASTERED' } }),
      prisma.userChunk.count({ where: { userId, voiceMasteredAt: { not: null } } }),
      prisma.userChunk.count({ where: { userId, uiState: 'RESERVE' } }),
      prisma.userChunk.count({ where: { userId, uiState: 'MASTERED', masteredAt: { gte: todayStart } } }),
      prisma.userChunk.count({ where: { userId, uiState: 'MASTERED', masteredAt: { gte: weekStart } } }),
    ]);

  const warmedUpTotal = Math.max(0, masteredTotal - voiceMasteredTotal);
  const reserveOrWarmupTotal = reserveTotal + warmedUpTotal;

  let celebrationText = '点亮你的第 1 个开口掌握词块，聊两句就能用起来';
  if (voiceMasteredTotal >= 20) {
    celebrationText = `太稳了！已亲口拿下 ${voiceMasteredTotal} 个地道词块，开口越来越像母语者`;
  } else if (voiceMasteredTotal > 0) {
    celebrationText = `太棒了！你已经亲口点亮了 ${voiceMasteredTotal} 个地道词块`;
  } else if (reserveOrWarmupTotal > 0) {
    celebrationText = `已有 ${reserveOrWarmupTotal} 个词块储备/热身中，在对话里脱口说出就能点亮`;
  }

  return {
    masteredTotal,
    voiceMasteredTotal,
    warmedUpTotal,
    reserveTotal,
    todayMasteredCount,
    weekMasteredCount,
    streakDays: user?.streakDays ?? 0,
    celebrationText,
  };
}
