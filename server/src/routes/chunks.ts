import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireUser, resolveUserId } from '../lib/auth.js';
import { HttpError, parseOrThrow } from '../lib/http.js';
import { ensureChunkInDictionary, isValidEnglishPhrase } from '../services/chunkCapture.js';
import {
  collectChunk,
  getNotebookStats,
  reviewChunk,
  syncDecayingChunks,
} from '../services/fsrs.js';
import { detectLocalChunkHits } from '../services/matcher.js';
import { isChunkRelevantForPersona, scoreChunkForPersona } from '../services/persona.js';

const ChunksListQuerySchema = z.object({
  filter: z.enum(['all', 'reserve', 'mastered']).optional(),
  search: z.string().trim().optional(),
  circle: z.enum(['TRADE', 'LIFE', 'SOCIAL']).optional(),
  domainTag: z.string().trim().optional(),
});

const CollectBodySchema = z
  .object({
    chunkId: z.string().min(1).optional(),
    canonicalForm: z.string().min(1).optional(),
    replySentenceZh: z.string().trim().min(1).max(1000).optional(),
    sourceType: z
      .enum(['ONBOARDING', 'DAILY_WORDS', 'SENTENCE', 'READING', 'CHAT', 'EVA'])
      .default('READING'),
    sourceLabel: z.string().trim().max(80).optional(),
  })
  .refine((v) => Boolean(v.chunkId || v.canonicalForm), {
    message: 'chunkId 或 canonicalForm 至少填一项',
  })
  .refine((v) => v.replySentenceZh === undefined || (
    v.sourceType === 'CHAT' && !v.chunkId && !!v.canonicalForm &&
    v.canonicalForm.trim().length <= 1000 && /[a-z]/i.test(v.canonicalForm) &&
    !/\p{Script=Han}/u.test(v.canonicalForm)
  ), {
    message: '请输入完整的英文回复和对应中文释义',
    path: ['canonicalForm'],
  });

const ReviewBodySchema = z.object({
  rating: z.enum(['AGAIN', 'HARD', 'GOOD', 'EASY']),
  source: z
    .enum(['ONBOARDING', 'DAILY_WORDS', 'SENTENCE', 'READING', 'CHAT', 'EVA'])
    .default('CHAT'),
  inputMode: z.enum(['VOICE', 'TEXT']).optional(),
  scaffoldAssisted: z.boolean().optional(),
  conversationId: z.string().optional(),
  messageId: z.string().optional(),
  sourceLabel: z.string().trim().max(80).optional(),
});

export async function chunkRoutes(app: FastifyInstance) {
  /**
   * 获取「生词笔记」短语列表（支持 全部 / 储备中 / 已掌握 筛选，严格不展示逾期/催债字段）
   */
  app.get('/api/chunks', async (req) => {
    const query = parseOrThrow(ChunksListQuerySchema, req.query ?? {});
    const userId = resolveUserId(req);
    const user = await requireUser(userId);
    await syncDecayingChunks(userId);

    const uiFilter =
      query.filter === 'reserve'
        ? 'RESERVE'
        : query.filter === 'mastered'
          ? 'MASTERED'
          : undefined;

    const userChunks = await prisma.userChunk.findMany({
      where: {
        userId,
        uiState: uiFilter ? uiFilter : { in: ['RESERVE', 'MASTERED'] },
        ...(query.search || query.circle || query.domainTag
          ? {
              chunk: {
                ...(query.circle ? { circle: query.circle } : {}),
                ...(query.domainTag ? { domainTags: { has: query.domainTag } } : {}),
                ...(query.search
                  ? {
                      OR: [
                        { canonicalForm: { contains: query.search, mode: 'insensitive' } },
                        { zh: { contains: query.search, mode: 'insensitive' } },
                      ],
                    }
                  : {}),
              },
            }
          : {}),
      },
      include: { chunk: true },
      orderBy: [{ uiState: 'desc' }, { updatedAt: 'desc' }],
    });

    const stats = await getNotebookStats(userId);

    const items = userChunks.map((uc) => ({
      id: uc.id,
      chunkId: uc.chunkId,
      uiState: uc.uiState,
      // 前台不暴露催债词，仅提供柔和的阶段标识供前端展示与推荐好友实战
      voiceMastered: Boolean(uc.voiceMasteredAt),
      lastInputMode: uc.lastInputMode,
      fadingStage: uc.fadingStage,
      exposureCount: uc.exposureCount,
      activeUseCount: uc.activeUseCount,
      voiceUseCount: uc.voiceUseCount,
      sourceType: uc.sourceType,
      sourceLabel: uc.sourceLabel,
      masteredAt: uc.masteredAt,
      reservedAt: uc.reservedAt,
      practiceQueueKind: uc.practiceQueueKind,
      practiceQueuedAt: uc.practiceQueuedAt,
      practiceDoneAt: uc.practiceDoneAt,
      chunk: uc.chunk,
    }));

    // Day-0 / 新手起手包：笔记少于 5 条且无筛选时，从当前主线和主攻圈层推荐 5 个高频起手词块
    let starterSuggestions: Array<(typeof items)[number]['chunk']> = [];
    if (!query.filter && !query.search && items.length < 5) {
      const existingIds = new Set(items.map((i) => i.chunkId));
      const activeTrack = await prisma.userTrack.findFirst({
        where: { userId, isActive: true },
        include: {
          track: {
            include: {
              lessons: {
                where: { status: 'PUBLISHED' },
                orderBy: { lessonNo: 'asc' },
                include: { chunks: { orderBy: { order: 'asc' }, include: { chunk: true } } },
              },
            },
          },
        },
      });
      const currentLesson =
        activeTrack?.track.lessons.find((l) => l.lessonNo === activeTrack.currentLessonNo) ??
        activeTrack?.track.lessons[0];

      const picked: Array<(typeof items)[number]['chunk']> = [];
      for (const lc of currentLesson?.chunks ?? []) {
        if (
          !existingIds.has(lc.chunkId) &&
          lc.chunk.status === 'PUBLISHED' &&
          isChunkRelevantForPersona(lc.chunk, user)
        ) {
          existingIds.add(lc.chunkId);
          picked.push(lc.chunk);
        }
      }
      if (picked.length < 5) {
        const extra = await prisma.chunk.findMany({
          where: {
            status: 'PUBLISHED',
            id: { notIn: [...existingIds] },
          },
          orderBy: { createdAt: 'asc' },
          take: 80,
        });
        const rankedExtra = extra
          .map((c) => ({ chunk: c, score: scoreChunkForPersona(c, user) }))
          .filter((item) => item.score >= 0)
          .sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            return user.speakLevel === 'ZERO'
              ? a.chunk.canonicalForm.length - b.chunk.canonicalForm.length
              : 0;
          });
        for (const item of rankedExtra) {
          if (picked.length >= 5) break;
          picked.push(item.chunk);
        }
      }
      starterSuggestions = picked.slice(0, 5);
    }

    return {
      stats,
      total: items.length,
      items,
      starterSuggestions,
    };
  });

  /** 「生词笔记」顶部只报喜不催债统计接口 */
  app.get('/api/chunks/stats', async (req) => {
    const userId = resolveUserId(req);
    await requireUser(userId);
    return getNotebookStats(userId);
  });

  /** 收藏短语进入浅黄储备（每日阅读点词 / 句型点查 / 对话译文点查 / Eva 卡片兜底自动抽取核心词块） */
  app.post('/api/chunks/collect', async (req) => {
    const body = parseOrThrow(CollectBodySchema, req.body ?? {});
    const userId = resolveUserId(req);
    await requireUser(userId);

    let resolvedChunkId = body.chunkId;
    let resolvedForm = body.canonicalForm;

    if (body.replySentenceZh && resolvedForm) {
      const sentence = resolvedForm.trim();
      const digest = createHash('sha256').update(sentence).digest('hex');
      const chunk = await prisma.chunk.upsert({
        where: { canonicalForm: sentence },
        update: {},
        create: {
          id: `chk_reply_${digest}`,
          canonicalForm: sentence,
          zh: body.replySentenceZh,
          ipa: '',
          variants: [],
          domainTags: [],
          category: '对话回复',
          source: 'CHAT',
          // 整句只进入用户学习记录，避免混入公开推荐内容。
          status: 'DRAFT',
        },
        select: { id: true },
      });
      resolvedChunkId = chunk.id;
    } else if (!resolvedChunkId && resolvedForm && !isValidEnglishPhrase(resolvedForm.trim())) {
      // Eva 点评等旧调用仍优先收藏推荐词块。
      const sentence = resolvedForm.trim();
      const [recentEva, dictChunks] = await Promise.all([
        prisma.evaReview.findFirst({
          where: { userId, nativeSays: sentence, recommendedPhrase: { not: null } },
          orderBy: { createdAt: 'desc' },
          select: { recommendedPhrase: true },
        }),
        prisma.chunk.findMany({
          where: { status: 'PUBLISHED' },
          select: { id: true, canonicalForm: true, variants: true },
        }),
      ]);
      if (recentEva?.recommendedPhrase && isValidEnglishPhrase(recentEva.recommendedPhrase)) {
        resolvedForm = recentEva.recommendedPhrase;
      } else {
        const hits = detectLocalChunkHits(sentence, dictChunks);
        if (hits.length > 0) {
          resolvedChunkId = hits[0].chunkId;
          resolvedForm = undefined;
        }
      }
    }

    const collection = {
      userId,
      chunkId: resolvedChunkId,
      canonicalForm: resolvedForm,
      sourceType: body.sourceType,
      sourceLabel: body.sourceLabel,
      practiceQueueKind: body.replySentenceZh ? 'SENTENCE' as const : 'WORD' as const,
    };
    const result = await collectChunk(collection).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return collectChunk(collection);
      }
      throw error;
    });

    const stats = await getNotebookStats(userId);
    return {
      ...result,
      stats,
    };
  });

  app.post('/api/chunks/:chunkId/finish-sentence-practice', async (req) => {
    const { chunkId } = parseOrThrow(z.object({ chunkId: z.string().min(1) }), req.params);
    const userId = resolveUserId(req);
    await requireUser(userId);
    await reviewChunk({
      userId,
      chunkId,
      rating: 'GOOD',
      source: 'SENTENCE',
      finishPracticeQueue: 'SENTENCE',
    });
    return { ok: true };
  });

  /** FSRS 记忆状态机复习状态更新接口 */
  app.post('/api/chunks/:chunkId/review', async (req) => {
    const { chunkId } = parseOrThrow(z.object({ chunkId: z.string().min(1) }), req.params);
    const body = parseOrThrow(ReviewBodySchema, req.body ?? {});
    const userId = resolveUserId(req);
    await requireUser(userId);

    const updated = await reviewChunk({
      userId,
      chunkId,
      rating: body.rating,
      source: body.source,
      inputMode: body.inputMode,
      scaffoldAssisted: body.scaffoldAssisted,
      conversationId: body.conversationId,
      messageId: body.messageId,
      sourceLabel: body.sourceLabel,
    });

    const stats = await getNotebookStats(userId);
    return {
      userChunk: updated,
      stats,
    };
  });

  /** 字典查询单个短语（支持 chunkId 或 canonicalForm） */
  app.get('/api/chunks/dictionary/:query', async (req) => {
    const { query } = parseOrThrow(z.object({ query: z.string().min(1) }), req.params);
    const userId = resolveUserId(req);
    await requireUser(userId);

    const decoded = decodeURIComponent(query).trim();
    let chunk = await prisma.chunk.findFirst({
      where: {
        OR: [
          { id: decoded },
          { canonicalForm: { equals: decoded, mode: 'insensitive' } },
        ],
      },
    });
    if (!chunk && !decoded.startsWith('chk_')) {
      const ensured = await ensureChunkInDictionary(decoded, { source: 'USER_LOOKUP' });
      chunk = ensured?.chunk ?? null;
    }
    if (!chunk) {
      throw new HttpError(404, 'CHUNK_NOT_FOUND', `未找到短语 ${decoded}`);
    }

    const userChunk = await prisma.userChunk.findUnique({
      where: { userId_chunkId: { userId, chunkId: chunk.id } },
    });

    return {
      chunk,
      uiState: userChunk?.uiState ?? 'UNSEEN',
      voiceMastered: Boolean(userChunk?.voiceMasteredAt),
    };
  });

  /** 从「生词笔记」移除指定词块 */
  app.delete('/api/chunks/:chunkId', async (req) => {
    const { chunkId } = parseOrThrow(z.object({ chunkId: z.string().min(1) }), req.params);
    const userId = resolveUserId(req);
    await requireUser(userId);

    await prisma.userChunk.deleteMany({
      where: { userId, chunkId },
    });

    const stats = await getNotebookStats(userId);
    return { ok: true, chunkId, stats };
  });
}
