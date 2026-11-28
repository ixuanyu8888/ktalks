import { createHash } from 'node:crypto';
import type { Chunk, Friend, Prisma, Reading, User } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { requireUser, resolveUserId } from '../lib/auth.js';
import { HttpError, parseOrThrow, startOfDayInTz, toDateStringInTz } from '../lib/http.js';
import { evaluateSentenceDrill } from '../services/ai/doubao.js';
import { collectChunk, reviewChunk, syncDecayingChunks } from '../services/fsrs.js';
import {
  isChunkRelevantForPersona,
  pickBestFriendForPersona,
  pickPreferredTrackForUser,
  scoreChunkForPersona,
  scoreReadingForPersona,
  scoreTrackForUser,
} from '../services/persona.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_WORD_LIMIT = 12;

function parseDrillsByLesson(raw: unknown, fallbackLessonNo: number): Record<string, number[]> {
  if (Array.isArray(raw)) {
    const nums = Array.from(
      new Set(raw.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0)),
    ).sort((a, b) => a - b);
    return nums.length ? { [String(fallbackLessonNo)]: nums } : {};
  }
  if (raw && typeof raw === 'object') {
    const out: Record<string, number[]> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!Array.isArray(v)) continue;
      const nums = Array.from(
        new Set(v.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0)),
      ).sort((a, b) => a - b);
      if (nums.length) out[k] = nums;
    }
    return out;
  }
  return {};
}

async function resolveActiveSceneContext(user: User) {
  const [activeUserTrack, circleStarter] = await Promise.all([
    prisma.userTrack.findFirst({
      where: { userId: user.id, isActive: true },
      include: {
        track: {
          include: {
            friend: { select: { id: true, name: true, roleLabel: true } },
            lessons: {
              where: { status: 'PUBLISHED' },
              orderBy: { lessonNo: 'asc' },
              include: { chunks: { orderBy: { order: 'asc' }, include: { chunk: true } } },
            },
          },
        },
      },
    }),
    prisma.circleStarter.findUnique({
      where: { circle: user.focusCircle },
      include: {
        chunk: true,
        friend: { select: { id: true, name: true, roleLabel: true } },
      },
    }),
  ]);

  let track = activeUserTrack?.track ?? null;
  let currentLessonNo = activeUserTrack?.currentLessonNo ?? 1;
  if (!track) {
    const allTracks = await prisma.sentenceTrack.findMany({
      orderBy: { sortOrder: 'asc' },
      include: {
        friend: { select: { id: true, name: true, roleLabel: true } },
        lessons: {
          where: { status: 'PUBLISHED' },
          orderBy: { lessonNo: 'asc' },
          include: { chunks: { orderBy: { order: 'asc' }, include: { chunk: true } } },
        },
      },
    });
    const fallbackTrack = pickPreferredTrackForUser(
      allTracks.filter((t) => t.lessons.length > 0),
      user,
    );
    track = fallbackTrack;
    currentLessonNo = fallbackTrack?.lessons[0]?.lessonNo ?? 1;
  }

  const lesson =
    track?.lessons.find((l) => l.lessonNo === currentLessonNo) ?? track?.lessons[0] ?? null;

  return {
    track,
    lesson,
    circleStarter,
    lessonChunks: lesson?.chunks.map((c) => c.chunk).filter((c) => c.status === 'PUBLISHED') ?? [],
  };
}

function dateForTzKey(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00Z`);
}

function stableOrderScore(seed: string): string {
  return createHash('sha1').update(seed).digest('hex');
}

function mentionsChunk(text: string, chunk: Chunk) {
  const lower = text.toLowerCase();
  return [chunk.canonicalForm, ...chunk.variants].some((form) => {
    const term = form.trim().toLowerCase();
    return term.length > 0 && lower.includes(term);
  });
}

async function recentPracticeWords(userId: string) {
  const now = Date.now();
  const weekAgo = new Date(now - 7 * DAY_MS);
  const threeDaysAgo = new Date(now - 3 * DAY_MS);
  const [userChunks, missed, assisted, helpMessages, reviews] = await Promise.all([
    prisma.userChunk.findMany({ where: { userId }, include: { chunk: true }, orderBy: { updatedAt: 'desc' } }),
    prisma.conversationTarget.findMany({
      where: { hit: false, conversation: { userId, roundCount: { gt: 0 }, lastMessageAt: { gte: weekAgo } } },
      include: { chunk: true, conversation: { include: { friend: true } } },
      orderBy: { conversation: { lastMessageAt: 'desc' } },
    }),
    prisma.messageChunkHit.findMany({
      where: { userId, scaffoldAssisted: true, createdAt: { gte: weekAgo } },
      include: { chunk: true, message: { include: { conversation: { include: { friend: true } } } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.message.findMany({
      where: { sender: 'FRIEND', helpTapped: true, createdAt: { gte: weekAgo }, conversation: { userId } },
      include: { conversation: { include: { friend: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.evaReview.findMany({
      where: { userId, createdAt: { gte: threeDaysAgo } },
      include: { conversation: { include: { targets: { include: { chunk: true } } } } },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  const chunkMap = new Map(userChunks.map((entry) => [entry.chunkId, entry]));
  const practice = new Map<string, { chunk: Chunk; originHint: string; originFriendId: string | null }>();
  function add(chunk: Chunk, originHint: string, originFriendId: string | null) {
    if (practice.size >= 4 || practice.has(chunk.id) || chunkMap.get(chunk.id)?.voiceMasteredAt) return;
    if (chunk.status !== 'PUBLISHED') return;
    practice.set(chunk.id, { chunk, originHint, originFriendId });
  }

  const chatEvidence = [
    ...missed.map((target) => ({
      chunk: target.chunk, friend: target.conversation.friend, at: target.conversation.lastMessageAt ?? target.conversation.startedAt,
    })),
    ...assisted.map((hit) => ({ chunk: hit.chunk, friend: hit.message.conversation.friend, at: hit.createdAt })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  for (const { chunk, friend } of chatEvidence) add(chunk, `上次和 ${friend.name} 聊卡壳`, friend.id);
  for (const message of helpMessages) {
    const { friend } = message.conversation;
    for (const { chunk } of userChunks) {
      if (mentionsChunk(message.textEn ?? '', chunk)) add(chunk, `你点过听不懂 · ${friend.name}`, friend.id);
      if (practice.size >= 4) break;
    }
    if (practice.size >= 4) break;
  }
  for (const review of reviews) {
    for (const { chunk } of userChunks) {
      if (mentionsChunk(`${review.youSaid} ${review.nativeSays}`, chunk)) {
        add(chunk, 'Eva 刚刚推荐', review.conversation.friendId);
      }
      if (practice.size >= 4) break;
    }
    for (const { chunk } of review.conversation.targets) {
      add(chunk, 'Eva 刚刚推荐', review.conversation.friendId);
    }
    if (practice.size >= 4) break;
  }
  for (const entry of userChunks) {
    if (entry.sourceType === 'EVA' && entry.updatedAt >= threeDaysAgo) add(entry.chunk, 'Eva 刚刚推荐', null);
    if (practice.size >= 4) break;
  }

  return { practice, chunkMap };
}

/**
 * 按「实战卡壳回流(0-4) + 当前场景核心词(Day 0 同源) + FSRS待巩固(2-4) + 圈层/通用未学新词」
 * 动态生成并锁定用户当日词包（ZERO 等级轻量化 8 词，其余 12 词）
 */
async function getOrCreateUserDailyPack(user: User, now = new Date()) {
  const todayKey = toDateStringInTz(now, user.timezone || 'Asia/Shanghai');
  const packDate = dateForTzKey(todayKey);
  const targetLimit = user.speakLevel === 'ZERO' ? 8 : DAILY_WORD_LIMIT;

  const [existingRaw, sceneCtx, queued] = await Promise.all([
    prisma.userDailyPackItem.findMany({
      where: { userId: user.id, date: packDate },
      orderBy: { order: 'asc' },
      include: { chunk: true },
    }),
    resolveActiveSceneContext(user),
    prisma.userChunk.findMany({
      where: { userId: user.id, practiceQueueKind: { not: null }, practiceDoneAt: null },
      select: { chunkId: true },
    }),
  ]);
  const queuedIds = new Set(queued.map((item) => item.chunkId));

  let existing = existingRaw;
  // 若用户更新了资料卡 / 切换了主线 / 切换了难度，保留已评分条目，智能重排未评分剩余词位
  const sceneChunkIds = sceneCtx.lessonChunks.map((c) => c.id);
  const unratedItems = existing.filter((e) => !e.rating);
  const missingSceneCore =
    sceneChunkIds.length > 0 &&
    !sceneChunkIds.some((id) => existing.some((e) => e.chunkId === id));
  const oldestUnratedAt = unratedItems.reduce<number>(
    (min, item) => Math.min(min, item.createdAt.getTime()),
    Infinity,
  );
  const personaUpdatedAfterPack =
    Boolean(user.personaUpdatedAt) &&
    Number.isFinite(oldestUnratedAt) &&
    user.personaUpdatedAt!.getTime() > oldestUnratedAt;
  const hasPersonaMismatchInUnrated = unratedItems.some(
    (e) => e.bucket !== 'CHAT_GAP' && !isChunkRelevantForPersona(e.chunk, user),
  );

  if (
    unratedItems.length > 0 &&
    (missingSceneCore ||
      existing.length !== targetLimit ||
      personaUpdatedAfterPack ||
      hasPersonaMismatchInUnrated)
  ) {
    await prisma.userDailyPackItem.deleteMany({
      where: {
        userId: user.id,
        date: packDate,
        rating: null,
      },
    });
    existing = existing.filter((e) => Boolean(e.rating));
  }

  if (existing.length >= targetLimit) {
    const chunkMap = new Map(
      (await prisma.userChunk.findMany({ where: { userId: user.id, chunkId: { in: existing.map((e) => e.chunkId) } } }))
        .map((uc) => [uc.chunkId, uc]),
    );
    return { packDate, items: existing, chunkMap, sceneCtx, targetLimit };
  }

  await syncDecayingChunks(user.id, now);
  const { practice, chunkMap } = await recentPracticeWords(user.id);

  const pickedIds = new Set(existing.map((e) => e.chunkId));
  const pendingRows: Array<{
    userId: string;
    date: Date;
    order: number;
    chunkId: string;
    bucket: string;
    originHint: string;
    originFriendId: string | null;
  }> = [];

  let nextOrder = (existing[existing.length - 1]?.order ?? 0) + 1;
  const pushPick = (
    chunkId: string,
    bucket: string,
    originHint: string,
    originFriendId: string | null = null,
  ) => {
    if (pickedIds.has(chunkId) || queuedIds.has(chunkId) || existing.length + pendingRows.length >= targetLimit) return false;
    pickedIds.add(chunkId);
    pendingRows.push({
      userId: user.id,
      date: packDate,
      order: nextOrder++,
      chunkId,
      bucket,
      originHint,
      originFriendId,
    });
    return true;
  };

  // 1) 实战卡壳回流（0~4 个）
  for (const { chunk, originHint, originFriendId } of practice.values()) {
    pushPick(chunk.id, 'CHAT_GAP', originHint, originFriendId);
  }

  // 2) 当前场景/句型核心词（Day 0 零聊天数据时排在最前，实现 词→句→篇→聊 同源）
  if (sceneCtx.track && sceneCtx.lesson) {
    for (const chunk of sceneCtx.lessonChunks) {
      if (chunkMap.get(chunk.id)?.voiceMasteredAt) continue;
      pushPick(
        chunk.id,
        'SCENE_CORE',
        `当前场景「${sceneCtx.track.title}」核心词`,
        sceneCtx.track.friendId,
      );
    }
  }
  if (
    sceneCtx.circleStarter?.chunk &&
    sceneCtx.circleStarter.chunk.status === 'PUBLISHED' &&
    isChunkRelevantForPersona(sceneCtx.circleStarter.chunk, user) &&
    !chunkMap.get(sceneCtx.circleStarter.chunk.id)?.voiceMasteredAt
  ) {
    pushPick(
      sceneCtx.circleStarter.chunk.id,
      'SCENE_CORE',
      `起手高频 · 去找 ${sceneCtx.circleStarter.friend.name} 聊就能用`,
      sceneCtx.circleStarter.friendId,
    );
  }

  // 3) FSRS 待巩固词（2~4 个，不显示逾期/催债词；过滤与当前资料定位明显冲突的词）
  const endOfToday = new Date(packDate.getTime() + DAY_MS);
  const dueUserChunks = await prisma.userChunk.findMany({
    where: {
      userId: user.id,
      voiceMasteredAt: null,
      chunk: { status: 'PUBLISHED' },
      OR: [
        { memoryState: 'DECAYING' },
        { memoryState: 'RESERVE', nextReviewAt: { lte: endOfToday } },
      ],
    },
    include: { chunk: true },
    orderBy: [{ memoryState: 'asc' }, { nextReviewAt: 'asc' }],
    take: 16,
  });
  let fsrsAdded = 0;
  for (const uc of dueUserChunks) {
    if (fsrsAdded >= 4) break;
    if (!isChunkRelevantForPersona(uc.chunk, user)) continue;
    if (pushPick(uc.chunkId, 'FSRS_DUE', '最近练过 · 再巩固一下')) {
      fsrsAdded += 1;
    }
  }

  // 4) 资料卡与兴趣驱动的新词补齐至 targetLimit（严格过滤不贴合 personaType 的专有词，ZERO 优先短词块）
  const threeDaysAgo = new Date(packDate.getTime() - 3 * DAY_MS);
  const [publishedChunks, recentPackRows] = await Promise.all([
    prisma.chunk.findMany({ where: { status: 'PUBLISHED' } }),
    prisma.userDailyPackItem.findMany({
      where: { userId: user.id, date: { gte: threeDaysAgo, lt: packDate } },
      select: { chunkId: true },
    }),
  ]);
  const recentSet = new Set(recentPackRows.map((r) => r.chunkId));

  const remainingSlots = targetLimit - (existing.length + pendingRows.length);
  if (remainingSlots > 0 && publishedChunks.length > pickedIds.size) {
    const candidates = publishedChunks
      .filter((c) => !pickedIds.has(c.id))
      .map((chunk) => {
        const uc = chunkMap.get(chunk.id);
        const unseen = !uc || uc.uiState === 'UNSEEN';
        const recentPenalty = recentSet.has(chunk.id) ? 1 : 0;
        const personaScore = scoreChunkForPersona(chunk, user);
        const compatible = personaScore >= 0;
        let tier = 5;
        let bucket = 'GENERAL_NEW';
        let originHint = '高频回温 · 保持语感';
        if (!compatible) {
          tier = 6;
          bucket = 'GENERAL_NEW';
          originHint = '拓展表达 · 备用词块';
        } else if (unseen && personaScore >= 3.0) {
          tier = 0;
          bucket = 'CIRCLE_NEW';
          originHint = '贴合你的资料 · 今日新词';
        } else if (unseen && personaScore >= 1.8) {
          tier = 1;
          bucket = 'GENERAL_NEW';
          originHint = '高频实用 · 今日新词';
        } else if (unseen) {
          tier = 2;
          bucket = 'GENERAL_NEW';
          originHint = '拓展表达 · 今日新词';
        } else if (!uc?.voiceMasteredAt) {
          tier = 3;
          bucket = 'FSRS_DUE';
          originHint = '温故知新 · 保持开口';
        } else {
          tier = 4;
        }
        const wordLen = chunk.canonicalForm.split(/\s+/).length;
        return {
          chunk,
          bucket,
          originHint,
          recentPenalty,
          tier,
          personaScore,
          lengthRank: user.speakLevel === 'ZERO' ? wordLen : user.speakLevel === 'STIFF' ? -wordLen : 0,
          reviewedAt: uc?.lastReviewedAt?.getTime() ?? 0,
          tieBreak: stableOrderScore(`${user.id}:${todayKey}:${chunk.id}`),
        };
      })
      .sort((a, b) =>
        a.recentPenalty - b.recentPenalty ||
        a.tier - b.tier ||
        b.personaScore - a.personaScore ||
        a.lengthRank - b.lengthRank ||
        (a.tier >= 3 ? a.reviewedAt - b.reviewedAt : 0) ||
        a.tieBreak.localeCompare(b.tieBreak),
      );

    for (const cand of candidates) {
      if (existing.length + pendingRows.length >= targetLimit) break;
      pushPick(cand.chunk.id, cand.bucket, cand.originHint);
    }
  }

  if (pendingRows.length > 0) {
    await prisma.userDailyPackItem.createMany({
      data: pendingRows,
      skipDuplicates: true,
    });
  }

  const finalItems = await prisma.userDailyPackItem.findMany({
    where: { userId: user.id, date: packDate },
    orderBy: { order: 'asc' },
    include: { chunk: true },
  });

  return { packDate, items: finalItems, chunkMap, sceneCtx, targetLimit };
}

type ReadingWithChunks = Reading & {
  chunks: Array<{ readingId: string; chunkId: string; chunk: Chunk }>;
};

async function assembleDailyReadingsForUser(
  user: User,
  targetCount: number,
  now = new Date(),
  slotMode: 'DAILY' | 'EXTRA' = 'DAILY',
) {
  const todayKey = toDateStringInTz(now, user.timezone || 'Asia/Shanghai');
  const packDate = dateForTzKey(todayKey);

  const [existingRaw, allPublished, userReadings, userChunks, recentDailyRows, sceneCtx, activeFriends] = await Promise.all([
    prisma.userDailyReadingItem.findMany({
      where: { userId: user.id, date: packDate },
      orderBy: { order: 'asc' },
      include: { reading: { include: { chunks: { include: { chunk: true } } } } },
    }),
    prisma.reading.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: [{ date: 'desc' }, { order: 'asc' }],
      include: { chunks: { include: { chunk: true } } },
    }),
    prisma.userReading.findMany({
      where: { userId: user.id },
      select: { readingId: true, readAt: true },
    }),
    prisma.userChunk.findMany({
      where: { userId: user.id, memoryState: { in: ['RESERVE', 'DECAYING'] } },
      select: { chunkId: true },
    }),
    prisma.userDailyReadingItem.findMany({
      where: {
        userId: user.id,
        date: { gte: new Date(packDate.getTime() - 7 * DAY_MS), lt: packDate },
      },
      select: { readingId: true },
    }),
    resolveActiveSceneContext(user),
    prisma.friend.findMany({
      where: { isActive: true, kind: 'FRIEND' },
      orderBy: { sortOrder: 'asc' },
    }),
  ]);

  const readMap = new Map(userReadings.map((ur) => [ur.readingId, ur.readAt]));

  // 若用户更新了资料卡 / 切换了主线，保留今天已读文章，自动重排今天尚未读的推荐文章
  let existing = existingRaw;
  if (slotMode === 'DAILY' && existing.length > 0) {
    const unreadInPack = existing.filter((e) => !readMap.has(e.readingId));
    const oldestUnreadAt = unreadInPack.reduce<number>(
      (min, item) => Math.min(min, item.createdAt.getTime()),
      Infinity,
    );
    const personaUpdatedAfterPack =
      Boolean(user.personaUpdatedAt) &&
      Number.isFinite(oldestUnreadAt) &&
      user.personaUpdatedAt!.getTime() > oldestUnreadAt;
    const hasMismatchReading = unreadInPack.some(
      (e) => scoreReadingForPersona(e.reading, user) < -2,
    );
    if (unreadInPack.length > 0 && (personaUpdatedAfterPack || hasMismatchReading)) {
      await prisma.userDailyReadingItem.deleteMany({
        where: { id: { in: unreadInPack.map((e) => e.id) } },
      });
      existing = existing.filter((e) => readMap.has(e.readingId));
    }
  }

  // Day 0 同源：把当前激活句型小节的核心词块 + 首聊起手词也纳入阅读词块匹配池
  const reserveIds = new Set(userChunks.map((uc) => uc.chunkId));
  for (const c of sceneCtx.lessonChunks) reserveIds.add(c.id);
  if (sceneCtx.circleStarter?.chunkId && isChunkRelevantForPersona(sceneCtx.circleStarter.chunk, user)) {
    reserveIds.add(sceneCtx.circleStarter.chunkId);
  }
  const recentAssignedIds = new Set(recentDailyRows.map((r) => r.readingId));
  const pickedIds = new Set(existing.map((e) => e.readingId));

  const unreadPool = allPublished.filter((r) => !readMap.has(r.id) && !pickedIds.has(r.id));
  const cappedTarget = Math.min(config.content.dailyReadingMaxSize, targetCount);

  if (existing.length < cappedTarget && allPublished.length > pickedIds.size) {
    const needed = cappedTarget - existing.length;
    const toAdd: Array<{
      userId: string;
      date: Date;
      order: number;
      readingId: string;
      slotType: string;
    }> = [];
    let nextOrder = (existing[existing.length - 1]?.order ?? 0) + 1;
    const pickedCategories = new Set(existing.map((e) => e.reading.category));

    const chooseOne = (pool: ReadingWithChunks[], slotType: string) => {
      if (!pool.length) return null;
      const chosen = pool[0];
      pickedIds.add(chosen.id);
      pickedCategories.add(chosen.category);
      toAdd.push({
        userId: user.id,
        date: packDate,
        order: nextOrder++,
        readingId: chosen.id,
        slotType,
      });
      return chosen;
    };

    const availableUnread = () => unreadPool.filter((r) => !pickedIds.has(r.id));

    for (let i = 0; i < needed; i++) {
      const slotIndex = existing.length + i;
      const candidates = availableUnread();

      if (candidates.length > 0) {
        if (slotMode === 'DAILY' && slotIndex === 0) {
          // 槽位 1：优先命中当前场景/储备词块 + 资料卡与兴趣高贴合
          const vocabRanked = [...candidates].sort((a, b) => {
            const aPersona = scoreReadingForPersona(a, user);
            const bPersona = scoreReadingForPersona(b, user);
            const aCompat = aPersona >= 0 ? 1 : 0;
            const bCompat = bPersona >= 0 ? 1 : 0;
            const aHits = a.chunks.filter((c) => reserveIds.has(c.chunkId)).length;
            const bHits = b.chunks.filter((c) => reserveIds.has(c.chunkId)).length;
            const aRecent = recentAssignedIds.has(a.id) ? 1 : 0;
            const bRecent = recentAssignedIds.has(b.id) ? 1 : 0;
            return (
              bCompat - aCompat ||
              bHits - aHits ||
              bPersona - aPersona ||
              aRecent - bRecent ||
              b.date.getTime() - a.date.getTime()
            );
          });
          chooseOne(vocabRanked, 'VOCAB_MATCH');
          continue;
        }

        if (slotMode === 'DAILY' && slotIndex === 1) {
          // 槽位 2：优先贴合用户资料卡的最新保鲜/热点改写未读短文
          const freshRanked = [...candidates].sort((a, b) => {
            const aPersona = scoreReadingForPersona(a, user);
            const bPersona = scoreReadingForPersona(b, user);
            const aCompat = aPersona >= 0 ? 1 : 0;
            const bCompat = bPersona >= 0 ? 1 : 0;
            const aNews = a.sourceType === 'NEWS_REWRITE' ? 0 : 1;
            const bNews = b.sourceType === 'NEWS_REWRITE' ? 0 : 1;
            const aRecent = recentAssignedIds.has(a.id) ? 1 : 0;
            const bRecent = recentAssignedIds.has(b.id) ? 1 : 0;
            return (
              bCompat - aCompat ||
              aNews - bNews ||
              bPersona - aPersona ||
              aRecent - bRecent ||
              b.date.getTime() - a.date.getTime() ||
              a.order - b.order
            );
          });
          chooseOne(freshRanked, 'FRESH');
          continue;
        }

        // 槽位 3 或加餐：优先贴合兴趣与资料卡的跨栏目轻量拓展（2-3 分钟）
        const exploreRanked = [...candidates].sort((a, b) => {
          const aPersona = scoreReadingForPersona(a, user);
          const bPersona = scoreReadingForPersona(b, user);
          const aCompat = aPersona >= 0 ? 1 : 0;
          const bCompat = bPersona >= 0 ? 1 : 0;
          const aNewCat = pickedCategories.has(a.category) ? 1 : 0;
          const bNewCat = pickedCategories.has(b.category) ? 1 : 0;
          const aRecent = recentAssignedIds.has(a.id) ? 1 : 0;
          const bRecent = recentAssignedIds.has(b.id) ? 1 : 0;
          return (
            bCompat - aCompat ||
            aNewCat - bNewCat ||
            bPersona - aPersona ||
            aRecent - bRecent ||
            a.durationMin - b.durationMin ||
            stableOrderScore(`${user.id}:${todayKey}:${a.id}`).localeCompare(
              stableOrderScore(`${user.id}:${todayKey}:${b.id}`),
            )
          );
        });
        chooseOne(exploreRanked, slotMode === 'EXTRA' ? 'EXTRA' : 'EXPLORE');
        continue;
      }

      // 仅当用户把全库文章都读完时，按资料卡贴合度与最早已读时间回流复习
      if (slotMode === 'DAILY') {
        const readFallback = allPublished
          .filter((r) => !pickedIds.has(r.id))
          .sort((a, b) => {
            const aCompat = scoreReadingForPersona(a, user) >= 0 ? 1 : 0;
            const bCompat = scoreReadingForPersona(b, user) >= 0 ? 1 : 0;
            const aRead = readMap.get(a.id)?.getTime() ?? 0;
            const bRead = readMap.get(b.id)?.getTime() ?? 0;
            return bCompat - aCompat || aRead - bRead || a.order - b.order;
          });
        if (!chooseOne(readFallback, 'EXPLORE')) break;
      } else {
        break;
      }
    }

    if (toAdd.length > 0) {
      await prisma.userDailyReadingItem.createMany({
        data: toAdd,
        skipDuplicates: true,
      });
    }
  }

  const finalPack = await prisma.userDailyReadingItem.findMany({
    where: { userId: user.id, date: packDate },
    orderBy: { order: 'asc' },
    include: { reading: { include: { chunks: { include: { chunk: true } } } } },
  });

  const finalIds = new Set(finalPack.map((p) => p.readingId));
  const remainingUnread = allPublished.filter((r) => !readMap.has(r.id) && !finalIds.has(r.id)).length;

  return {
    packDate,
    packItems: finalPack,
    readMap,
    reserveIds,
    sceneCtx,
    activeFriends,
    hasMoreUnread: remainingUnread > 0,
    canLoadMore: finalPack.length < config.content.dailyReadingMaxSize && remainingUnread > 0,
    addedCount: Math.max(0, finalPack.length - existing.length),
  };
}

const RateWordBodySchema = z.object({
  rating: z.enum(['UNKNOWN', 'FUZZY', 'MASTERED']),
});

const ActivateTrackBodySchema = z.object({
  lessonNo: z.number().int().min(1).max(50).optional(),
});

const DrillsBodySchema = z.object({
  lessonNo: z.number().int().min(1).max(50).optional(),
  drillsDone: z.array(z.number().int().min(0).max(20)),
});

const EvaluateDrillBodySchema = z.object({
  trackId: z.string().min(1),
  lessonNo: z.number().int().min(1).max(50),
  drillIndex: z.number().int().min(0).max(20),
  spoken: z.string().max(1000),
  targetEn: z.string().min(1).max(1000),
  promptZh: z.string().max(500).default(''),
  skeleton: z.string().max(300).optional(),
  keyPhrases: z.array(z.string().max(80)).max(6).optional(),
});

function pickPracticeFriendForReading(
  reading: ReadingWithChunks,
  user: User,
  friends: Friend[],
  fallbackFriendId: string,
): string {
  const best = pickBestFriendForPersona(friends, user, {
    circle: reading.circle,
    domainTags: reading.chunks.flatMap((c) => c.chunk.domainTags),
    textHint: `${reading.category} ${reading.enTitle} ${reading.zhTitle}`,
    fallbackFriendId,
  });
  return best?.id ?? fallbackFriendId ?? 'sam';
}

export async function dailyRoutes(app: FastifyInstance) {
  /** 获取每日单词（按用户每日动态组卷 + Day 0 场景同源对齐 + 语境来源提示） */
  app.get('/api/daily/words', async (req) => {
    const userId = resolveUserId(req);
    const user = await requireUser(userId);
    const { packDate, items, chunkMap, sceneCtx, targetLimit } = await getOrCreateUserDailyPack(user);

    // 补充近期 Eva 对比点评，给回流词块提供真实语境锚点
    const recentReviews = await prisma.evaReview.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 8,
      include: { conversation: { include: { friend: { select: { name: true } } } } },
    });

    const enriched = items.map((item) => {
      const uc = chunkMap.get(item.chunkId);
      let originContext: string | null = null;
      if (item.bucket === 'CHAT_GAP') {
        const matchedReview = recentReviews.find((r) =>
          mentionsChunk(`${r.youSaid} ${r.nativeSays}`, item.chunk),
        );
        if (matchedReview) {
          originContext = `之前和 ${matchedReview.conversation.friend.name} 聊时你说了「${matchedReview.youSaid}」，地道说法可用这个`;
        }
      } else if (item.bucket === 'SCENE_CORE' && sceneCtx.lesson) {
        originContext = `对应今日句型「${sceneCtx.lesson.headline}」，热身完就能直接开口用`;
      }

      return {
        id: item.id,
        date: item.date,
        order: item.order,
        chunkId: item.chunkId,
        chunk: item.chunk,
        bucket: item.bucket,
        originHint: item.originHint,
        originContext,
        originFriendId: item.originFriendId,
        userRating: item.rating ?? null,
        attempts: item.attempts,
        uiState: uc?.uiState ?? 'UNSEEN',
        memoryState: uc?.memoryState ?? 'UNSEEN',
        voiceMastered: Boolean(uc?.voiceMasteredAt),
      };
    });

    const todayStart = startOfDayInTz(new Date(), user.timezone || 'Asia/Shanghai');
    const queuedWords = await prisma.userChunk.findMany({
      where: {
        userId,
        practiceQueueKind: 'WORD',
        OR: [{ practiceDoneAt: null }, { practiceDoneAt: { gte: todayStart } }],
      },
      include: { chunk: true },
      orderBy: [{ practiceQueuedAt: 'asc' }, { id: 'asc' }],
    });
    const baseItemsByChunk = new Map(items.map((item) => [item.chunkId, item]));
    for (const word of queuedWords) {
      const base = baseItemsByChunk.get(word.chunkId);
      if (base && (!word.practiceDoneAt && (!base.rating || base.rating === 'UNKNOWN') ||
        (word.practiceQueuedAt && word.practiceQueuedAt <= base.updatedAt))) continue;
      enriched.push({
        id: `collected:${word.chunkId}`,
        date: packDate,
        order: (enriched[enriched.length - 1]?.order ?? 0) + 1,
        chunkId: word.chunkId,
        chunk: word.chunk,
        bucket: 'COLLECTED',
        originHint: '你收下的词块',
        originContext: word.sourceLabel,
        originFriendId: null,
        userRating: word.practiceDoneAt ? (word.uiState === 'MASTERED' ? 'MASTERED' : 'FUZZY') : null,
        attempts: 0,
        uiState: word.uiState,
        memoryState: word.memoryState,
        voiceMastered: Boolean(word.voiceMasteredAt),
      });
    }

    const completedCount = enriched.filter(
      (i) => i.userRating === 'FUZZY' || i.userRating === 'MASTERED',
    ).length;

    return {
      date: packDate,
      total: enriched.length,
      completedCount,
      recommendedGoal: user.speakLevel === 'ZERO' ? Math.min(6, targetLimit) : targetLimit,
      speakLevel: user.speakLevel,
      activeTrackTitle: sceneCtx.track?.title ?? null,
      activeFriendId: sceneCtx.track?.friendId ?? sceneCtx.circleStarter?.friendId ?? 'alex',
      items: enriched,
    };
  });

  /** 每日单词三档过词：UNKNOWN（移至队尾）/ FUZZY（浅黄储备）/ MASTERED（点亮荧光绿） */
  app.post('/api/daily/words/:dailyWordId/rate', async (req) => {
    const { dailyWordId } = parseOrThrow(z.object({ dailyWordId: z.string().min(1) }), req.params);
    const body = parseOrThrow(RateWordBodySchema, req.body ?? {});
    const userId = resolveUserId(req);
    await requireUser(userId);

    const syncChunkRating = async (chunkId: string, category: string | null, labelPrefix = '每日单词') => {
      if (body.rating === 'FUZZY') {
        const res = await collectChunk({
          userId,
          chunkId,
          sourceType: 'DAILY_WORDS',
          sourceLabel: `${labelPrefix} · ${category ?? '高频词块'}`,
        });
        return res.userChunk;
      }
      return reviewChunk({
        userId,
        chunkId,
        rating: body.rating === 'MASTERED' ? 'EASY' : 'AGAIN',
        source: 'DAILY_WORDS',
        sourceLabel: `${labelPrefix} · ${category ?? '高频词块'}`,
      });
    };

    // 1) 新版按人动态词包条目
    const packItem = await prisma.userDailyPackItem.findFirst({
      where: { id: dailyWordId, userId },
      include: { chunk: true },
    });
    if (packItem) {
      const updatedPackItem = await prisma.userDailyPackItem.update({
        where: { id: packItem.id },
        data: {
          rating: body.rating,
          attempts: { increment: 1 },
        },
      });
      const userChunk = await syncChunkRating(packItem.chunkId, packItem.chunk.category);
      if (body.rating !== 'UNKNOWN') {
        await prisma.userChunk.updateMany({
          where: {
            userId,
            chunkId: packItem.chunkId,
            practiceQueueKind: 'WORD',
            practiceQueuedAt: { lte: updatedPackItem.updatedAt },
            practiceDoneAt: null,
          },
          data: { practiceDoneAt: updatedPackItem.updatedAt },
        });
      }
      return {
        dailyWordId,
        rating: body.rating,
        userDailyWord: updatedPackItem,
        userChunk,
      };
    }

    if (dailyWordId.startsWith('collected:')) {
      const chunkId = dailyWordId.slice('collected:'.length);
      if (body.rating === 'UNKNOWN') return { dailyWordId, rating: body.rating };
      const userChunk = await reviewChunk({
        userId,
        chunkId,
        rating: body.rating === 'MASTERED' ? 'EASY' : 'HARD',
        source: 'DAILY_WORDS',
        finishPracticeQueue: 'WORD',
      });
      return { dailyWordId, rating: body.rating, userChunk };
    }

    // 2) 兼容旧版 chat: 前缀
    if (dailyWordId.startsWith('chat:')) {
      const chunkId = dailyWordId.slice('chat:'.length);
      if (!chunkId) throw new HttpError(404, 'DAILY_WORD_NOT_FOUND', '未找到该每日单词条目');
      const userChunk = await reviewChunk({
        userId,
        chunkId,
        rating: body.rating === 'MASTERED' ? 'EASY' : body.rating === 'FUZZY' ? 'HARD' : 'AGAIN',
        source: 'DAILY_WORDS',
        sourceLabel: '每日单词 · 对话复习',
      });
      return { dailyWordId, rating: body.rating, userDailyWord: null, userChunk };
    }

    // 3) 兼容旧版静态 DailyWord ID
    const dailyWord = await prisma.dailyWord.findUnique({
      where: { id: dailyWordId },
      include: { chunk: true },
    });
    if (!dailyWord) {
      throw new HttpError(404, 'DAILY_WORD_NOT_FOUND', '未找到该每日单词条目');
    }

    const userDailyWord = await prisma.userDailyWord.upsert({
      where: { userId_dailyWordId: { userId, dailyWordId } },
      create: { userId, dailyWordId, rating: body.rating, attempts: 1 },
      update: { rating: body.rating, attempts: { increment: 1 } },
    });

    const userChunk = await syncChunkRating(dailyWord.chunkId, dailyWord.chunk.category);
    return {
      dailyWordId,
      rating: body.rating,
      userDailyWord,
      userChunk,
    };
  });

  /** 获取每日句型主线（含单节三步内容、核心词块三色状态与按用户资料卡排序推荐） */
  app.get('/api/daily/sentences', async (req) => {
    const userId = resolveUserId(req);
    const user = await requireUser(userId);

    const [tracks, userTracks] = await Promise.all([
      prisma.sentenceTrack.findMany({
        orderBy: { sortOrder: 'asc' },
        include: {
          friend: {
            select: { id: true, name: true, initial: true, roleLabel: true, accent: true, gender: true, voicePreset: true },
          },
          lessons: {
            where: { status: 'PUBLISHED' },
            orderBy: { lessonNo: 'asc' },
            include: {
              chunks: {
                orderBy: { order: 'asc' },
                include: { chunk: true },
              },
            },
          },
        },
      }),
      prisma.userTrack.findMany({ where: { userId } }),
    ]);

    const chunkIds = tracks.flatMap((t) =>
      t.lessons.flatMap((l) => l.chunks.map((c) => c.chunkId)),
    );
    const userChunks = chunkIds.length
      ? await prisma.userChunk.findMany({
          where: { userId, chunkId: { in: chunkIds } },
          select: { chunkId: true, uiState: true, memoryState: true },
        })
      : [];

    const trackProgressMap = new Map(userTracks.map((ut) => [ut.trackId, ut]));
    const chunkStateMap = new Map(userChunks.map((uc) => [uc.chunkId, uc]));

    const enrichedTracks = tracks
      .filter((t) => t.lessons.length > 0)
      .map((t) => {
        const ut = trackProgressMap.get(t.id);
        const currentLessonNo = ut?.currentLessonNo ?? t.lessons[0]?.lessonNo ?? 1;
        const drillsByLesson = parseDrillsByLesson(ut?.drillsDone, currentLessonNo);
        const currentDrillsDone = drillsByLesson[String(currentLessonNo)] ?? [];
        const completedLessonsCount = t.lessons.filter((l) => {
          const done = drillsByLesson[String(l.lessonNo)] ?? [];
          const totalDrills = Array.isArray(l.drills) ? l.drills.length : 3;
          return totalDrills > 0 && done.length >= totalDrills;
        }).length;
        const personaScore = scoreTrackForUser(t, user);
        return {
          ...t,
          totalLessons: Math.max(t.lessons.length, t.totalLessons),
          recommended: personaScore >= 8,
          _personaScore: personaScore,
          userProgress: {
            isActive: ut?.isActive ?? false,
            currentLessonNo,
            drillsDone: currentDrillsDone,
            drillsByLesson,
            completedLessonsCount,
          },
          lessons: t.lessons.map((l) => ({
            ...l,
            chunks: l.chunks.map((lc) => ({
              ...lc,
              uiState: chunkStateMap.get(lc.chunkId)?.uiState ?? 'UNSEEN',
              memoryState: chunkStateMap.get(lc.chunkId)?.memoryState ?? 'UNSEEN',
            })),
          })),
        };
      })
      .sort((a, b) => b._personaScore - a._personaScore || a.sortOrder - b.sortOrder)
      .map(({ _personaScore: _ignored, ...rest }) => rest);

    const activeTrack =
      enrichedTracks.find((t) => t.userProgress.isActive) ?? enrichedTracks[0] ?? null;

    return {
      activeTrackId: activeTrack?.id ?? null,
      tracks: enrichedTracks,
    };
  });

  /** 切换每日句型主线 / 切换节次（保留每节历史 drillsDone 进度，并同步刷新今日未评单词与未读阅读） */
  app.post('/api/daily/sentences/tracks/:trackId/activate', async (req) => {
    const { trackId } = parseOrThrow(z.object({ trackId: z.string().min(1) }), req.params);
    const body = parseOrThrow(ActivateTrackBodySchema, req.body ?? {});
    const userId = resolveUserId(req);
    const user = await requireUser(userId);

    const track = await prisma.sentenceTrack.findUnique({
      where: { id: trackId },
      include: {
        lessons: {
          where: { status: 'PUBLISHED' },
          orderBy: { lessonNo: 'asc' },
        },
      },
    });
    if (!track) {
      throw new HttpError(404, 'TRACK_NOT_FOUND', `未找到句型主线 ${trackId}`);
    }

    const validLessonNo =
      body.lessonNo && track.lessons.some((l) => l.lessonNo === body.lessonNo)
        ? body.lessonNo
        : undefined;
    const defaultLessonNo = validLessonNo ?? track.lessons[0]?.lessonNo ?? 1;

    const userTrack = await prisma.$transaction(async (tx) => {
      const existing = await tx.userTrack.findUnique({
        where: { userId_trackId: { userId, trackId } },
      });
      await tx.userTrack.updateMany({
        where: { userId },
        data: { isActive: false },
      });
      const drillsByLesson = parseDrillsByLesson(
        existing?.drillsDone,
        existing?.currentLessonNo ?? defaultLessonNo,
      );
      return tx.userTrack.upsert({
        where: { userId_trackId: { userId, trackId } },
        create: {
          userId,
          trackId,
          isActive: true,
          currentLessonNo: defaultLessonNo,
          drillsDone: {} as Prisma.InputJsonValue,
        },
        update: {
          isActive: true,
          ...(validLessonNo !== undefined ? { currentLessonNo: validLessonNo } : {}),
          drillsDone: drillsByLesson as Prisma.InputJsonValue,
        },
      });
    });

    // 同步清理今日未评分非卡壳词位与未读阅读位，让「词→句→篇」即刻对齐新场景
    const todayKey = toDateStringInTz(new Date(), user.timezone || 'Asia/Shanghai');
    const packDate = dateForTzKey(todayKey);
    const [readTodayRows] = await Promise.all([
      prisma.userReading.findMany({ where: { userId }, select: { readingId: true } }),
      prisma.userDailyPackItem.deleteMany({
        where: { userId, date: packDate, rating: null, bucket: { not: 'CHAT_GAP' } },
      }),
    ]);
    const readIds = readTodayRows.map((r) => r.readingId);
    await prisma.userDailyReadingItem.deleteMany({
      where: {
        userId,
        date: packDate,
        ...(readIds.length ? { readingId: { notIn: readIds } } : {}),
      },
    });

    return { userTrack };
  });

  /** 保存句型内化（02 · 3 组递进中文场景指令）按节练习进度 */
  app.post('/api/daily/sentences/tracks/:trackId/drills', async (req) => {
    const { trackId } = parseOrThrow(z.object({ trackId: z.string().min(1) }), req.params);
    const body = parseOrThrow(DrillsBodySchema, req.body ?? {});
    const userId = resolveUserId(req);
    await requireUser(userId);

    const track = await prisma.sentenceTrack.findUnique({ where: { id: trackId } });
    if (!track) {
      throw new HttpError(404, 'TRACK_NOT_FOUND', `未找到句型主线 ${trackId}`);
    }

    const existing = await prisma.userTrack.findUnique({
      where: { userId_trackId: { userId, trackId } },
    });
    const targetLessonNo = body.lessonNo ?? existing?.currentLessonNo ?? 1;
    const mergedMap = parseDrillsByLesson(existing?.drillsDone, existing?.currentLessonNo ?? targetLessonNo);
    const normalized = Array.from(new Set(body.drillsDone)).sort((a, b) => a - b);
    mergedMap[String(targetLessonNo)] = normalized;

    const userTrack = await prisma.userTrack.upsert({
      where: { userId_trackId: { userId, trackId } },
      create: {
        userId,
        trackId,
        isActive: true,
        currentLessonNo: targetLessonNo,
        drillsDone: mergedMap as Prisma.InputJsonValue,
      },
      update: {
        drillsDone: mergedMap as Prisma.InputJsonValue,
        ...(body.lessonNo ? { currentLessonNo: body.lessonNo } : {}),
      },
    });

    return { userTrack, drillsDone: normalized, drillsByLesson: mergedMap };
  });

  /** 句型内化口语语义判定（支持同义正确表达通过，并给出 1 句自然微调） */
  app.post('/api/daily/sentences/evaluate-drill', async (req) => {
    const body = parseOrThrow(EvaluateDrillBodySchema, req.body ?? {});
    const userId = resolveUserId(req);
    const user = await requireUser(userId);

    const result = await evaluateSentenceDrill({
      spoken: body.spoken,
      targetEn: body.targetEn,
      promptZh: body.promptZh,
      skeleton: body.skeleton,
      keyPhrases: body.keyPhrases,
      speakLevel: user.speakLevel,
    });

    return {
      trackId: body.trackId,
      lessonNo: body.lessonNo,
      drillIndex: body.drillIndex,
      ...result,
    };
  });

  async function buildDailyReadingsPayload(
    user: User,
    packDate: Date,
    packItems: Array<{
      order: number;
      slotType: string;
      reading: ReadingWithChunks;
    }>,
    readMap: Map<string, Date>,
    hasMoreUnread: boolean,
    canLoadMore: boolean,
    friends: Friend[],
    reserveIds?: Set<string>,
    fallbackFriendId = 'sam',
  ) {
    const chunkIds = packItems.flatMap((p) => p.reading.chunks.map((c) => c.chunkId));
    const userChunks = chunkIds.length
      ? await prisma.userChunk.findMany({
          where: { userId: user.id, chunkId: { in: chunkIds } },
          select: { chunkId: true, uiState: true, memoryState: true },
        })
      : [];
    const chunkStateMap = new Map(userChunks.map((uc) => [uc.chunkId, uc]));

    const enriched = packItems.map((item) => {
      const r = item.reading;
      const matchedChunkForms = r.chunks
        .filter((rc) => reserveIds?.has(rc.chunkId))
        .map((rc) => rc.chunk.canonicalForm);
      return {
        ...r,
        date: packDate,
        order: item.order,
        num: String(item.order).padStart(2, '0'),
        slotType: item.slotType,
        isRead: readMap.has(r.id),
        readAt: readMap.get(r.id) ?? null,
        matchedChunkForms,
        practiceFriendId: pickPracticeFriendForReading(r, user, friends, fallbackFriendId),
        chunks: r.chunks.map((rc) => ({
          ...rc,
          uiState: chunkStateMap.get(rc.chunkId)?.uiState ?? 'UNSEEN',
          memoryState: chunkStateMap.get(rc.chunkId)?.memoryState ?? 'UNSEEN',
        })),
      };
    });

    return {
      date: packDate,
      total: enriched.length,
      readCount: enriched.filter((r) => r.isRead).length,
      playlistIds: enriched.map((r) => r.id),
      hasMoreUnread,
      canLoadMore,
      items: enriched,
    };
  }

  /** 获取每日精选阅读（默认 3 篇未读：当前场景/生词匹配 + 热点保鲜 + 轻量拓展，全程贴合用户资料卡） */
  app.get('/api/daily/readings', async (req) => {
    const userId = resolveUserId(req);
    const user = await requireUser(userId);
    const result = await assembleDailyReadingsForUser(
      user,
      config.content.dailyReadingSize,
      new Date(),
      'DAILY',
    );
    const fallbackFriendId =
      result.sceneCtx.track?.friendId ?? result.sceneCtx.circleStarter?.friendId ?? 'sam';
    return buildDailyReadingsPayload(
      user,
      result.packDate,
      result.packItems,
      result.readMap,
      result.hasMoreUnread,
      result.canLoadMore,
      result.activeFriends,
      result.reserveIds,
      fallbackFriendId,
    );
  });

  /** 当日再加看 3 篇未读文章（单日上限 9 篇） */
  app.post('/api/daily/readings/more', async (req) => {
    const userId = resolveUserId(req);
    const user = await requireUser(userId);
    const now = new Date();
    const todayKey = toDateStringInTz(now, user.timezone || 'Asia/Shanghai');
    const packDate = dateForTzKey(todayKey);

    const currentCount = await prisma.userDailyReadingItem.count({
      where: { userId, date: packDate },
    });
    const nextTarget = Math.min(
      config.content.dailyReadingMaxSize,
      Math.max(config.content.dailyReadingSize, currentCount) + 3,
    );

    const result = await assembleDailyReadingsForUser(user, nextTarget, now, 'EXTRA');
    const fallbackFriendId =
      result.sceneCtx.track?.friendId ?? result.sceneCtx.circleStarter?.friendId ?? 'sam';
    const payload = await buildDailyReadingsPayload(
      user,
      result.packDate,
      result.packItems,
      result.readMap,
      result.hasMoreUnread,
      result.canLoadMore,
      result.activeFriends,
      result.reserveIds,
      fallbackFriendId,
    );
    return {
      ...payload,
      addedCount: result.addedCount,
    };
  });

  /** 获取单篇每日阅读详情（支持连播上/下一篇导航） */
  app.get('/api/daily/readings/:id', async (req) => {
    const { id } = parseOrThrow(z.object({ id: z.string().min(1) }), req.params);
    const userId = resolveUserId(req);
    const user = await requireUser(userId);

    const reading = await prisma.reading.findUnique({
      where: { id },
      include: { chunks: { include: { chunk: true } } },
    });
    if (!reading) {
      throw new HttpError(404, 'READING_NOT_FOUND', '未找到该阅读文章');
    }

    const todayKey = toDateStringInTz(new Date(), user.timezone || 'Asia/Shanghai');
    const packDate = dateForTzKey(todayKey);
    const dailyPlaylist = await prisma.userDailyReadingItem.findMany({
      where: { userId, date: packDate },
      orderBy: { order: 'asc' },
      select: { readingId: true, order: true },
    });

    let prevId: string | null = null;
    let nextId: string | null = null;
    const playlistIdx = dailyPlaylist.findIndex((p) => p.readingId === reading.id);
    if (playlistIdx !== -1) {
      prevId = playlistIdx > 0 ? dailyPlaylist[playlistIdx - 1].readingId : null;
      nextId =
        playlistIdx < dailyPlaylist.length - 1 ? dailyPlaylist[playlistIdx + 1].readingId : null;
    } else {
      const siblings = await prisma.reading.findMany({
        where: { date: reading.date, status: 'PUBLISHED' },
        orderBy: { order: 'asc' },
        select: { id: true, order: true },
      });
      const idx = siblings.findIndex((s) => s.id === reading.id);
      prevId = idx > 0 ? siblings[idx - 1].id : null;
      nextId = idx >= 0 && idx < siblings.length - 1 ? siblings[idx + 1].id : null;
    }

    const [userReading, userChunks] = await Promise.all([
      prisma.userReading.findUnique({
        where: { userId_readingId: { userId, readingId: reading.id } },
      }),
      prisma.userChunk.findMany({
        where: { userId, chunkId: { in: reading.chunks.map((c) => c.chunkId) } },
        select: { chunkId: true, uiState: true, memoryState: true },
      }),
    ]);

    const chunkStateMap = new Map(userChunks.map((uc) => [uc.chunkId, uc]));

    return {
      reading: {
        ...reading,
        isRead: Boolean(userReading),
        readAt: userReading?.readAt ?? null,
        chunks: reading.chunks.map((rc) => ({
          ...rc,
          uiState: chunkStateMap.get(rc.chunkId)?.uiState ?? 'UNSEEN',
          memoryState: chunkStateMap.get(rc.chunkId)?.memoryState ?? 'UNSEEN',
        })),
      },
      prevId,
      nextId,
    };
  });

  /** 标记文章已读，并记录文中目标短语的输入端曝光 */
  app.post('/api/daily/readings/:id/read', async (req) => {
    const { id } = parseOrThrow(z.object({ id: z.string().min(1) }), req.params);
    const userId = resolveUserId(req);
    await requireUser(userId);

    const reading = await prisma.reading.findUnique({
      where: { id },
      include: { chunks: true },
    });
    if (!reading) {
      throw new HttpError(404, 'READING_NOT_FOUND', '未找到该阅读文章');
    }

    const userReading = await prisma.userReading.upsert({
      where: { userId_readingId: { userId, readingId: id } },
      create: { userId, readingId: id },
      update: { readAt: new Date() },
    });

    // 为该篇文章中已进入笔记的短语增加输入曝光
    if (reading.chunks.length > 0) {
      await prisma.userChunk.updateMany({
        where: {
          userId,
          chunkId: { in: reading.chunks.map((c) => c.chunkId) },
        },
        data: { exposureCount: { increment: 1 } },
      });
    }

    return { userReading };
  });
}
