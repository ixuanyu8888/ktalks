import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireUser, resolveUserId } from '../lib/auth.js';
import { HttpError, parseOrThrow } from '../lib/http.js';
import {
  deliverDueProactiveMessages,
  ensureVoiceAudioForMessages,
  getCantSayHints,
  getOrCreateConversation,
  getPostTurnEnrichment,
  markMessageHelpTapped,
  runProactivePulse,
  sendChatMessage,
  translateConversationIntent,
  triggerEvaReviewAndFollowup,
} from '../services/chat.js';
import { evaluateDirectorOutreach } from '../services/director.js';
import { hydrateSceneBriefForDisplay } from '../services/persona.js';

const PracticeContextSchema = z.object({
  source: z.enum(['WORDS', 'SENTENCE', 'READING', 'NOTES']),
  title: z.string().trim().min(1).max(120),
  promptZh: z.string().trim().max(200).optional(),
  readingTitle: z.string().trim().max(160).optional(),
  readingSummary: z.string().trim().max(200).optional(),
});

const CreateConversationSchema = z.object({
  friendId: z.string().min(1),
  forceNew: z.boolean().optional(),
  isFirstSession: z.boolean().optional(),
  starterChunkId: z.string().min(1).optional(),
  starterChunkIds: z.array(z.string().min(1)).max(3).optional(),
  practiceContext: PracticeContextSchema.optional(),
});

const SendMessageSchema = z.object({
  inputMode: z.enum(['VOICE', 'TEXT']).default('VOICE'),
  text: z.string().max(2000).optional(),
  audioBase64: z.string().optional(),
  audioFormat: z.enum(['wav', 'mp3', 'm4a', 'pcm', 'ogg']).optional(),
  durationSec: z.number().int().min(1).max(300).optional(),
  usedCantSay: z.boolean().optional(),
  cantSayLevel: z.number().int().min(1).max(3).optional(),
  scaffoldAssisted: z.boolean().optional(),
  awaitEva: z.boolean().optional(),
});

const DeliverProactiveSchema = z.object({
  proactiveId: z.string().min(1).optional(),
});

const PulseProactiveSchema = z.object({
  trigger: z.enum(['CHAT_MOMENTUM', 'STUDY_WARM', 'DIRECTOR_REVIEW', 'APP_OPEN', 'HOME_PULSE']).default('HOME_PULSE'),
  excludeFriendId: z.string().min(1).optional(),
  referrerFriendId: z.string().min(1).optional(),
  focusChunkId: z.string().min(1).optional(),
});

const TranslateIntentSchema = z.object({
  intentZh: z.string().trim().min(1, '请输入想表达的中文').max(300),
});

export async function chatRoutes(app: FastifyInstance) {
  /** 获取当前用户的全部会话列表（置顶 Eva + 好友 + 未归档临时会话） */
  app.get('/api/conversations', async (req) => {
    const userId = resolveUserId(req);
    await requireUser(userId);

    const conversations = await prisma.conversation.findMany({
      where: { userId },
      orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
      include: {
        friend: {
          select: {
            id: true,
            kind: true,
            name: true,
            initial: true,
            roleLabel: true,
            circle: true,
            accent: true,
            gender: true,
            city: true,
            voicePreset: true,
            interactionMode: true,
            defaultSceneBrief: true,
          },
        },
        starterChunk: {
          select: { id: true, canonicalForm: true, zh: true, ipa: true, audioUrl: true },
        },
      },
    });

    const sorted = [...conversations]
      .sort((a, b) => {
        if (a.friend.kind === 'TEACHER' && b.friend.kind !== 'TEACHER') return -1;
        if (b.friend.kind === 'TEACHER' && a.friend.kind !== 'TEACHER') return 1;
        return 0;
      })
      .map((conv) => ({
        ...conv,
        sceneBrief: hydrateSceneBriefForDisplay(conv.sceneBrief, conv.friend.defaultSceneBrief, conv.friend),
      }));

    return { conversations: sorted };
  });

  /** 打开或新建与某位好友 / Eva / 临时联系人的会话（自动注入导演隐藏考纲） */
  app.post('/api/conversations', async (req) => {
    const body = parseOrThrow(CreateConversationSchema, req.body ?? {});
    const userId = resolveUserId(req);
    await requireUser(userId);

    const conversation = await getOrCreateConversation(userId, body.friendId, {
      forceNew: body.forceNew,
      isFirstSession: body.isFirstSession,
      starterChunkId: body.starterChunkId,
      starterChunkIds: body.starterChunkIds,
      practiceContext: body.practiceContext,
    });

    return {
      conversation: {
        ...conversation,
        sceneBrief: hydrateSceneBriefForDisplay(
          conversation.sceneBrief,
          conversation.friend.defaultSceneBrief,
          conversation.friend,
        ),
        messages: conversation.messages.filter((m) => m.type !== 'SCENE_BRIEF'),
      },
    };
  });

  /** 获取单个会话详情（含消息记录、隐藏考纲命中状态、首聊提示词） */
  app.get('/api/conversations/:id', async (req) => {
    const { id } = parseOrThrow(z.object({ id: z.string().min(1) }), req.params);
    const userId = resolveUserId(req);
    await requireUser(userId);

    const conversation = await prisma.conversation.findUnique({
      where: { id },
      include: {
        friend: true,
        starterChunk: true,
        messages: {
          where: { type: { not: 'SCENE_BRIEF' } },
          orderBy: { createdAt: 'asc' },
          include: {
            hits: {
              include: { chunk: { select: { id: true, canonicalForm: true, zh: true } } },
            },
          },
        },
        targets: {
          include: {
            chunk: {
              select: { id: true, canonicalForm: true, zh: true, ipa: true, audioUrl: true },
            },
          },
        },
        evaReviews: { orderBy: { createdAt: 'desc' }, take: 3 },
      },
    });

    if (!conversation || conversation.userId !== userId) {
      throw new HttpError(404, 'CONVERSATION_NOT_FOUND', '会话不存在');
    }

    await ensureVoiceAudioForMessages(conversation.friend, conversation.messages);

    if (conversation.unreadCount > 0) {
      await prisma.conversation.update({
        where: { id: conversation.id },
        data: { unreadCount: 0 },
      });
      conversation.unreadCount = 0;
    }

    return {
      conversation: {
        ...conversation,
        sceneBrief: hydrateSceneBriefForDisplay(
          conversation.sceneBrief,
          conversation.friend.defaultSceneBrief,
          conversation.friend,
        ),
      },
    };
  });

  /**
   * 核心实战接口：发送消息（支持语音 ASR / 打字区分记账、纯中文拦截、两级短语命中、首轮定级调语速、满 3/6 轮 Eva 点评）
   */
  app.post('/api/conversations/:id/messages', async (req) => {
    const { id } = parseOrThrow(z.object({ id: z.string().min(1) }), req.params);
    const body = parseOrThrow(SendMessageSchema, req.body ?? {});
    const userId = resolveUserId(req);
    await requireUser(userId);

    return sendChatMessage({
      userId,
      conversationId: id,
      inputMode: body.inputMode,
      text: body.text,
      audioBase64: body.audioBase64,
      audioFormat: body.audioFormat,
      durationSec: body.durationSec,
      usedCantSay: body.usedCantSay,
      cantSayLevel: body.cantSayLevel,
      scaffoldAssisted: body.scaffoldAssisted,
      awaitEva: body.awaitEva,
    });
  });

  /** 点击对方语音条下方「听不懂」：原地展译 + 重置连续不求助计数 + 0.85x 慢速重播提示 */
  app.post('/api/conversations/:id/messages/:messageId/help', async (req) => {
    const params = parseOrThrow(
      z.object({ id: z.string().min(1), messageId: z.string().min(1) }),
      req.params,
    );
    const userId = resolveUserId(req);
    await requireUser(userId);

    return markMessageHelpTapped(userId, params.id, params.messageId);
  });

  /** 获取右下角「不会说」3 档梯度提示（严格执行撤梯子高亮控制） */
  app.post('/api/conversations/:id/cant-say', async (req) => {
    const { id } = parseOrThrow(z.object({ id: z.string().min(1) }), req.params);
    const userId = resolveUserId(req);
    await requireUser(userId);

    return getCantSayHints(userId, id);
  });

  /** 中文嘴替：把中文意图结合当前聊天语境转为 1 个核心词块 + 2 条地道口语回复 */
  app.post('/api/conversations/:id/translate-intent', async (req) => {
    const { id } = parseOrThrow(z.object({ id: z.string().min(1) }), req.params);
    const body = parseOrThrow(TranslateIntentSchema, req.body ?? {});
    const userId = resolveUserId(req);
    await requireUser(userId);

    return translateConversationIntent(userId, id, body.intentZh);
  });

  /** 手动触发 Eva 对比点评与次日剧情摘要（方便联调或即时复盘） */
  app.post('/api/conversations/:id/eva-review', async (req) => {
    const { id } = parseOrThrow(z.object({ id: z.string().min(1) }), req.params);
    const userId = resolveUserId(req);
    await requireUser(userId);

    return triggerEvaReviewAndFollowup({ userId, conversationId: id });
  });

  /** 获取 Eva 的全部对比点评与次日剧情摘要记录 */
  app.get('/api/eva/reviews', async (req) => {
    const userId = resolveUserId(req);
    await requireUser(userId);

    const reviews = await prisma.evaReview.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: {
        conversation: {
          select: {
            id: true,
            friend: { select: { id: true, name: true, roleLabel: true } },
          },
        },
        followup: true,
      },
      take: 20,
    });

    return { reviews };
  });

  /** 获取待触发的次日续接 / 导演来信排期（供客户端注册 iOS 本地通知） */
  app.get('/api/proactive/pending', async (req) => {
    const userId = resolveUserId(req);
    await requireUser(userId);

    const items = await prisma.proactiveMessage.findMany({
      where: { userId, status: 'SCHEDULED' },
      orderBy: { scheduledAt: 'asc' },
      include: {
        friend: {
          select: { id: true, name: true, initial: true, roleLabel: true, accent: true },
        },
      },
    });

    return { items };
  });

  /** 投递到期（或指定 ID）的次日续接消息到对应好友会话 */
  app.post('/api/proactive/deliver', async (req) => {
    const body = parseOrThrow(DeliverProactiveSchema, req.body ?? {});
    const userId = resolveUserId(req);
    await requireUser(userId);

    return deliverDueProactiveMessages(userId, { forceId: body.proactiveId });
  });

  /** 触发一次导演引擎主动来信评估（自动遵守免打扰、24h冷却、每日上限 2 次、未读 ≥2 暂停） */
  app.post('/api/proactive/director-check', async (req) => {
    const userId = resolveUserId(req);
    await requireUser(userId);

    return evaluateDirectorOutreach(userId);
  });

  /** 站内热情脉冲：投递到期来信，并在用户热情在线时动态引入/触发一条好友来信，同时为后台锁屏通知补齐排期 */
  app.post('/api/proactive/pulse', async (req) => {
    const body = parseOrThrow(PulseProactiveSchema, req.body ?? {});
    const userId = resolveUserId(req);
    await requireUser(userId);

    return runProactivePulse(userId, body);
  });

  /** 轮询某一轮消息的异步润色（inlineUpgrade）与 Eva 点评结果 */
  app.get('/api/conversations/:id/post-turn', async (req) => {
    const { id } = parseOrThrow(z.object({ id: z.string().min(1) }), req.params);
    const { messageId } = parseOrThrow(z.object({ messageId: z.string().min(1) }), req.query ?? {});
    const userId = resolveUserId(req);
    await requireUser(userId);

    return getPostTurnEnrichment(userId, id, messageId);
  });

  /** 标记单个会话已读 */
  app.post('/api/conversations/:id/read', async (req) => {
    const { id } = parseOrThrow(z.object({ id: z.string().min(1) }), req.params);
    const userId = resolveUserId(req);
    await requireUser(userId);

    const existing = await prisma.conversation.findUnique({ where: { id }, select: { id: true, userId: true } });
    if (!existing || existing.userId !== userId) {
      throw new HttpError(404, 'CONVERSATION_NOT_FOUND', '会话不存在');
    }

    await prisma.conversation.update({
      where: { id },
      data: { unreadCount: 0 },
    });

    return { ok: true, id };
  });

  /** 暂时归档并隐藏单个会话 */
  app.post('/api/conversations/:id/archive', async (req) => {
    const { id } = parseOrThrow(z.object({ id: z.string().min(1) }), req.params);
    const userId = resolveUserId(req);
    await requireUser(userId);

    const existing = await prisma.conversation.findUnique({ where: { id }, select: { id: true, userId: true } });
    if (!existing || existing.userId !== userId) {
      throw new HttpError(404, 'CONVERSATION_NOT_FOUND', '会话不存在');
    }

    await prisma.conversation.update({
      where: { id },
      data: { status: 'ARCHIVED', archivedAt: new Date(), unreadCount: 0 },
    });

    return { ok: true, id };
  });
}
