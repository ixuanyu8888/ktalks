import type {
  Conversation,
  ConversationTarget,
  FirstRoundGrade,
  Friend,
  InputMode,
  Message,
  Prisma,
  User,
} from '@prisma/client';
import { prisma, redis } from '../db.js';
import { enforceDailyAiQuota } from '../lib/auth.js';
import {
  formatSceneBriefSummary,
  HttpError,
  parseSceneBrief,
  parseStarterOptions,
  redisGetSafe,
  redisSetSafe,
  toDateStringInTz,
  truncateChars,
  type SceneBrief,
} from '../lib/http.js';
import { generateEvaReviewAndSummary } from './ai/deepseek.js';
import {
  checkSemanticEquivalence,
  detectInlineUpgrade,
  detectLinkingTip,
  extractPersonaPatchWithAI,
  generateCantSayHints,
  generateEvaAnswer,
  generateFriendReply,
  generatePracticeOpener,
  pickNaturalFollowupText,
  translateChineseIntent,
  type InlineUpgrade,
} from './ai/doubao.js';
import { synthesizeSpeech, transcribeAudio } from './ai/volcSpeech.js';
import {
  computeNextDayFollowupTime,
  evaluateEngagementOutreach,
  isWithinDndWindow,
  selectHiddenTargets,
  type OutreachTrigger,
} from './director.js';
import { applyChatChunkHit, collectChunk } from './fsrs.js';
import { ensureChunkInDictionary } from './chunkCapture.js';
import {
  detectLocalChunkHits,
  EVA_CHINESE_INTERCEPT_TIP,
  isChineseDominant,
} from './matcher.js';
import {
  applyPersonaPatchToUser,
  buildEvaPersonaSummaryZh,
  buildPersonalizedFriendOpener,
  buildSceneBriefForTopic,
  hasPersonaDisclosureSignal,
  isFriendAllowedForPersonaOutreach,
  toUserPersonaContext,
} from './persona.js';

const MS_PER_DAY = 24 * 3600 * 1000;
const ENRICHMENT_TTL_MS = 10 * 60 * 1000;
const ENRICHMENT_TTL_SEC = 600;

type PostTurnEnrichment = {
  userId: string;
  conversationId: string;
  status: 'pending' | 'ready';
  inlineUpgrade: InlineUpgrade | null;
  semanticHits: Array<{ chunkId: string; canonicalForm: string; matchedText: string }>;
  evaReview: {
    id: string;
    youSaid: string;
    nativeSays: string;
    recommendedPhrase?: string | null;
    comment: string | null;
    storySummary: string | null;
  } | null;
  nextDayFollowup: Awaited<ReturnType<typeof triggerEvaReviewAndFollowup>>['nextDayFollowup'] | null;
  personaUpdated?: boolean;
  updatedUser?: User | null;
  updatedAt: number;
};

const postTurnEnrichments = new Map<string, PostTurnEnrichment>();

function prunePostTurnEnrichments(nowTs = Date.now()) {
  for (const [key, item] of postTurnEnrichments.entries()) {
    if (nowTs - item.updatedAt > ENRICHMENT_TTL_MS) {
      postTurnEnrichments.delete(key);
    }
  }
}

async function savePostTurnEnrichment(messageId: string, entry: PostTurnEnrichment) {
  prunePostTurnEnrichments();
  postTurnEnrichments.set(messageId, entry);
  await redisSetSafe(`ktalk:post-turn:${messageId}`, JSON.stringify(entry), ENRICHMENT_TTL_SEC);
}

async function loadPostTurnEnrichment(messageId: string): Promise<PostTurnEnrichment | null> {
  prunePostTurnEnrichments();
  const inMem = postTurnEnrichments.get(messageId);
  if (inMem) return inMem;
  const raw = await redisGetSafe(`ktalk:post-turn:${messageId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as PostTurnEnrichment;
  } catch {
    return null;
  }
}

export async function getPostTurnEnrichment(
  userId: string,
  conversationId: string,
  messageId: string,
) {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { id: true, userId: true },
  });
  if (!conversation || conversation.userId !== userId) {
    throw new HttpError(404, 'CONVERSATION_NOT_FOUND', '会话不存在');
  }
  const entry = await loadPostTurnEnrichment(messageId);
  if (entry && entry.userId === userId && entry.conversationId === conversationId) {
    return {
      status: entry.status,
      inlineUpgrade: entry.inlineUpgrade,
      semanticHits: entry.semanticHits,
      evaReview: entry.evaReview,
      nextDayFollowup: entry.nextDayFollowup,
      personaUpdated: Boolean(entry.personaUpdated),
      updatedUser: entry.updatedUser ?? null,
    };
  }
  // Redis/内存过期或服务重启时，直接回查数据库里已落库的 inlineUpgrade
  const msg = await prisma.message.findUnique({
    where: { id: messageId },
    select: { inlineUpgrade: true },
  });
  return {
    status: 'ready' as const,
    inlineUpgrade: (msg?.inlineUpgrade as InlineUpgrade | null) ?? null,
    semanticHits: [],
    evaReview: null,
    nextDayFollowup: null,
    personaUpdated: false,
    updatedUser: null,
  };
}

const conversationTargets = {
  orderBy: { priority: 'desc' },
  include: {
    chunk: { select: { id: true, canonicalForm: true, zh: true, ipa: true, audioUrl: true } },
  },
} satisfies Prisma.ConversationTargetFindManyArgs;

async function pinConversationTargets(conversationId: string, chunkIds: string[], explicitStarter = false) {
  return prisma.$transaction(async (tx) => {
    // Serialize changes to the same conversation so two writers cannot leave extra targets behind.
    await tx.$queryRaw`SELECT "id" FROM "Conversation" WHERE "id" = ${conversationId} FOR UPDATE`;
    if (explicitStarter) {
      await tx.conversation.update({
        where: { id: conversationId },
        data: { starterChunkId: chunkIds[0], unreadCount: 0 },
      });
      await tx.conversationTarget.updateMany({
        where: { conversationId, priority: 99, chunkId: { not: chunkIds[0] } },
        data: { priority: 2 },
      });
    }

    for (const chunkId of chunkIds.slice(0, 2)) {
      const priority = explicitStarter ? 99 : 98;
      const state = { priority, highlightInHint: explicitStarter, hit: false };
      const existing = await tx.conversationTarget.findUnique({
        where: { conversationId_chunkId: { conversationId, chunkId } },
      });
      if (!explicitStarter && existing?.priority === 99) continue;
      await tx.conversationTarget.upsert({
        where: { conversationId_chunkId: { conversationId, chunkId } },
        create: { conversationId, chunkId, ...state },
        update: { ...state, hitAt: null },
      });
    }

    const targets = await tx.conversationTarget.findMany({
      where: { conversationId },
      ...conversationTargets,
    });
    targets.sort((a, b) => b.priority - a.priority || Number(chunkIds.includes(b.chunkId)) - Number(chunkIds.includes(a.chunkId)));
    const extraIds = targets.slice(2).map((target) => target.id);
    if (extraIds.length) await tx.conversationTarget.deleteMany({ where: { id: { in: extraIds } } });
    return targets.slice(0, 2);
  });
}

function mergeMemorySummary(note: string, previous: string | null) {
  const merged: string[] = [];
  let length = 0;
  for (const part of [note, ...(previous?.split('；') ?? [])]) {
    const entry = part.trim();
    if (!entry || merged.some((item) => item.toLowerCase() === entry.toLowerCase())) continue;
    const nextLength = length + Array.from(entry).length + (merged.length ? 1 : 0);
    if (nextLength > 90) break;
    merged.push(entry);
    length = nextLength;
  }
  return merged.join('；');
}

export async function ensureVoiceAudioForMessages(
  friend: Pick<Friend, 'id' | 'kind' | 'voicePreset' | 'accent' | 'gender'>,
  messages: Message[],
) {
  if (friend.kind === 'TEACHER') return;
  for (const msg of messages) {
    if (msg.sender !== 'FRIEND' || msg.type !== 'VOICE' || msg.audioUrl) continue;
    const text = msg.textEn?.trim();
    if (!text) continue;
    const tts = await synthesizeSpeech({
      text,
      friendId: friend.id,
      voicePreset: friend.voicePreset,
      accent: friend.accent,
      gender: friend.gender,
      speechRate: msg.speechRate ?? 1.0,
    }).catch(() => null);
    if (!tts?.audioUrl) continue;
    const durationSec = msg.durationSec ?? tts.durationSec;
    await prisma.message.update({
      where: { id: msg.id },
      data: { audioUrl: tts.audioUrl, durationSec },
    }).catch(() => undefined);
    msg.audioUrl = tts.audioUrl;
    msg.durationSec = durationSec;
  }
}

export type PracticeLaunchContext = {
  source: 'WORDS' | 'SENTENCE' | 'READING' | 'NOTES';
  title: string;
  promptZh?: string;
  readingTitle?: string;
  readingSummary?: string;
};

function buildPracticeSceneBrief(
  friend: Pick<Friend, 'name' | 'roleLabel' | 'interactionMode' | 'defaultSceneBrief'>,
  ctx: PracticeLaunchContext,
  targetChunks: Array<{ canonicalForm: string; zh: string }>,
): SceneBrief {
  const base = parseSceneBrief(friend.defaultSceneBrief);
  const mode = friend.interactionMode === 'CASUAL' ? ('CASUAL' as const) : ('SCENARIO' as const);
  const chunkLabels = targetChunks.map((c) => `${c.canonicalForm}（${c.zh}）`);
  const suggestedPhrase = chunkLabels.length ? `试着用出：${chunkLabels.join(' / ')}` : undefined;

  if (ctx.source === 'READING') {
    const readingName = ctx.readingSummary || ctx.title;
    return {
      mode,
      tag: '读后顺口聊',
      ...(mode === 'SCENARIO' && base?.userRole ? { userRole: base.userRole } : {}),
      background: `你刚听读完《${readingName}》，现在和 ${friend.name}（${friend.roleLabel}）顺口聊聊你对这篇内容的看法。`,
      topicFocus: `围绕《${readingName}》交流真实观点，不用背原文，用自己的话聊就行`,
      goal: '用 1~2 句英文自然说出你的想法或经历',
      talkAngles: [
        '说说你对这篇话题的第一感受',
        '结合你自己的工作或生活举个小例子',
        `反问 ${friend.name} 对这件事怎么看`,
      ],
      ...(suggestedPhrase ? { suggestedPhrase } : {}),
    };
  }
  if (ctx.source === 'SENTENCE') {
    return {
      mode,
      tag: '句型实战验收',
      ...(mode === 'SCENARIO' && base?.userRole ? { userRole: base.userRole } : {}),
      background: `刚在每日句型里练完「${ctx.title}」${ctx.promptZh ? `（${ctx.promptZh}）` : ''}，现在直接和 ${friend.name} 真人语境实战验收。`,
      topicFocus: `顺着 ${friend.name} 的提问，把刚练熟的句型自然套进回复里`,
      goal: '在真实对话里亲口说出刚练的句型和表达',
      talkAngles: [
        '先给一个简洁明确的直接回应',
        '套用刚练熟的句型骨架补一句细节',
        '确认下一步安排或时间点',
      ],
      ...(suggestedPhrase ? { suggestedPhrase } : {}),
    };
  }
  return {
    mode,
    tag: '带词开口实战',
    ...(mode === 'SCENARIO' && base?.userRole ? { userRole: base.userRole } : {}),
    background: `带着刚热身的表达「${ctx.title}」来找 ${friend.name}（${friend.roleLabel}）实战，亲口说进对话里即可点亮掌握。`,
    topicFocus: `围绕「${ctx.title}」对应的真实情境自然接话，把词块脱口说出来`,
    goal: '把目标表达亲口说进对话里，完成语音掌握点亮',
    talkAngles: [
      '先回应对方刚问的具体情况',
      `找个顺口的位置把「${ctx.title}」带进去`,
      '顺势补一句自己的补充说明或反问',
    ],
    ...(suggestedPhrase ? { suggestedPhrase } : {}),
  };
}

export async function getOrCreateConversation(
  userId: string,
  friendId: string,
  options: {
    forceNew?: boolean;
    isFirstSession?: boolean;
    starterChunkId?: string | null;
    starterChunkIds?: string[];
    practiceContext?: PracticeLaunchContext;
  } = {},
): Promise<
  Conversation & {
    friend: Friend;
    messages: Message[];
    targets: Array<ConversationTarget & { chunk: { id: string; canonicalForm: string; zh: string; ipa: string; audioUrl: string | null } }>;
  }
> {
  const [user, friend] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId } }),
    prisma.friend.findUnique({ where: { id: friendId } }),
  ]);
  if (!user) throw new HttpError(404, 'USER_NOT_FOUND', '用户不存在');
  if (!friend) throw new HttpError(404, 'FRIEND_NOT_FOUND', `未找到好友 ${friendId}`);

  const requestedChunkIds = Array.from(
    new Set([options.starterChunkId, ...(options.starterChunkIds ?? [])].filter((id): id is string => Boolean(id))),
  ).slice(0, 2);

  let requestedChunks: Array<{ id: string; canonicalForm: string; zh: string }> = [];
  if (requestedChunkIds.length > 0) {
    requestedChunks = await prisma.chunk.findMany({
      where: { id: { in: requestedChunkIds } },
      select: { id: true, canonicalForm: true, zh: true },
    });
    if (options.starterChunkId && !requestedChunks.some((c) => c.id === options.starterChunkId)) {
      throw new HttpError(404, 'CHUNK_NOT_FOUND', '未找到这个词块');
    }
  }
  const validChunkIds = requestedChunkIds.filter((id) => requestedChunks.some((c) => c.id === id));
  const primaryStarterChunkId = validChunkIds[0] ?? null;

  if (!options.forceNew) {
    const existing = await prisma.conversation.findFirst({
      where: { userId, friendId, status: 'ACTIVE' },
      orderBy: { updatedAt: 'desc' },
      include: {
        friend: true,
        messages: { orderBy: { createdAt: 'asc' } },
        targets: conversationTargets,
      },
    });
    if (existing) {
      await ensureVoiceAudioForMessages(existing.friend, existing.messages);
      let targets = existing.targets;
      if (validChunkIds.length > 0) {
        targets = await pinConversationTargets(existing.id, validChunkIds, true);
      }

      if (options.practiceContext && existing.friend.kind !== 'TEACHER') {
        const now = new Date();
        const practiceBrief = buildPracticeSceneBrief(
          existing.friend,
          options.practiceContext,
          requestedChunks,
        );
        const lastMsg = existing.messages[existing.messages.length - 1];
        const prevBrief = parseSceneBrief(existing.sceneBrief);
        const recentlyLaunchedSameTopic =
          prevBrief?.background === practiceBrief.background &&
          lastMsg?.sender === 'FRIEND' &&
          now.getTime() - lastMsg.createdAt.getTime() < 2 * 60 * 1000;

        if (!recentlyLaunchedSameTopic) {
          const existingFriendState = await prisma.userFriendState.findUnique({
            where: { userId_friendId: { userId, friendId: existing.friend.id } },
            select: { memorySummary: true },
          });
          const opener = await generatePracticeOpener({
            friend: existing.friend,
            source: options.practiceContext.source,
            title: options.practiceContext.title,
            promptZh: options.practiceContext.promptZh,
            readingTitle: options.practiceContext.readingTitle,
            readingSummary: options.practiceContext.readingSummary,
            targetChunks: requestedChunks.map((c) => ({ canonicalForm: c.canonicalForm, zh: c.zh })),
            shortReplies: existing.shortReplies || user.speakLevel === 'ZERO',
            userPersona: toUserPersonaContext(user),
            sceneBrief: practiceBrief,
            memorySummary: existingFriendState?.memorySummary ?? null,
          });
          const tts = await synthesizeSpeech({
            text: opener.en,
            friendId: existing.friend.id,
            voicePreset: existing.friend.voicePreset,
            accent: existing.friend.accent,
            gender: existing.friend.gender,
            speechRate: existing.speechRate,
          }).catch(() => null);

          const friendMsg = await prisma.message.create({
            data: {
              conversationId: existing.id,
              sender: 'FRIEND',
              type: 'VOICE',
              textEn: opener.en,
              textZh: opener.zh,
              audioUrl: tts?.audioUrl ?? null,
              durationSec: tts?.durationSec ?? Math.max(3, Math.round(opener.en.split(/\s+/).length / 2.6)),
              speechRate: existing.speechRate,
              createdAt: now,
            },
          });

          await prisma.conversation.update({
            where: { id: existing.id },
            data: {
              sceneBrief: practiceBrief as Prisma.InputJsonValue,
              starterChunkId: primaryStarterChunkId ?? existing.starterChunkId,
              unreadCount: 0,
              lastPreview: opener.en.slice(0, 120),
              lastMessageAt: now,
            },
          });

          return {
            ...existing,
            targets,
            starterChunkId: primaryStarterChunkId ?? existing.starterChunkId,
            sceneBrief: practiceBrief as Prisma.JsonValue,
            unreadCount: 0,
            lastPreview: opener.en.slice(0, 120),
            lastMessageAt: now,
            messages: [...existing.messages, friendMsg],
          };
        }
      }

      if (validChunkIds.length > 0) {
        return { ...existing, targets, starterChunkId: primaryStarterChunkId, unreadCount: 0 };
      }
      if (existing.unreadCount > 0) {
        await prisma.conversation.update({
          where: { id: existing.id },
          data: { unreadCount: 0 },
        });
        existing.unreadCount = 0;
      }
      return existing;
    }
  }

  // 首周规则 2 & 4 & 5：判断是否首场会话
  const existingFriendConvCount = await prisma.conversation.count({
    where: { userId, friend: { kind: 'FRIEND' } },
  });
  const isFirstSession =
    friend.kind === 'FRIEND' &&
    (options.isFirstSession ?? (!user.firstSessionDoneAt && existingFriendConvCount === 0));

  let starterChunkId = primaryStarterChunkId;
  if (isFirstSession && !starterChunkId && friend.circle) {
    const starter = await prisma.circleStarter.findUnique({
      where: { circle: friend.circle },
    });
    if (starter && starter.friendId === friend.id) {
      starterChunkId = starter.chunkId;
    } else if (starter) {
      starterChunkId = starter.chunkId;
    }
  }

  const subtitlesExpanded = isFirstSession || (friend.kind !== 'TEACHER' && user.speakLevel === 'ZERO');
  const evaReviewDueRound = isFirstSession ? 3 : 6;
  const speechRate = friend.kind !== 'TEACHER' && user.speakLevel === 'ZERO' ? 0.88 : 1.0;
  const shortReplies = friend.kind !== 'TEACHER' && user.speakLevel === 'ZERO';
  const now = new Date();
  const userPersona = toUserPersonaContext(user);

  const targets = friend.kind !== 'TEACHER'
    ? await selectHiddenTargets(userId, friend, { starterChunkId, limit: 2 })
    : [];
  // 若带了第 2 个场景词块，顺手补进目标考纲
  if (validChunkIds.length > 1 && friend.kind !== 'TEACHER') {
    const secondId = validChunkIds[1];
    if (!targets.some((t) => t.chunk.id === secondId)) {
      const secondChunk = await prisma.chunk.findUnique({ where: { id: secondId } });
      if (secondChunk) {
        if (targets.length >= 2) targets[1] = { chunk: secondChunk, priority: 98, highlightInHint: true };
        else targets.push({ chunk: secondChunk, priority: 98, highlightInHint: true });
      }
    }
  }

  const personalizedDefault = buildPersonalizedFriendOpener(friend, userPersona);
  let openerEn = personalizedDefault.en;
  let openerZh = personalizedDefault.zh;
  const sceneBrief =
    friend.kind === 'TEACHER'
      ? null
      : options.practiceContext
        ? buildPracticeSceneBrief(
            friend,
            options.practiceContext,
            requestedChunks,
          )
        : buildSceneBriefForTopic({
            friend,
            user: userPersona,
          });

  if (options.practiceContext && friend.kind !== 'TEACHER') {
    const friendStateForNew = await prisma.userFriendState.findUnique({
      where: { userId_friendId: { userId, friendId: friend.id } },
      select: { memorySummary: true },
    });
    const generated = await generatePracticeOpener({
      friend,
      source: options.practiceContext.source,
      title: options.practiceContext.title,
      promptZh: options.practiceContext.promptZh,
      readingTitle: options.practiceContext.readingTitle,
      readingSummary: options.practiceContext.readingSummary,
      targetChunks: requestedChunks.map((c) => ({ canonicalForm: c.canonicalForm, zh: c.zh })),
      shortReplies,
      userPersona,
      sceneBrief,
      memorySummary: friendStateForNew?.memorySummary ?? null,
    });
    openerEn = generated.en;
    openerZh = generated.zh;
  }

  const openerTts = friend.kind !== 'TEACHER'
    ? await synthesizeSpeech({
        text: openerEn,
        friendId: friend.id,
        voicePreset: friend.voicePreset,
        accent: friend.accent,
        gender: friend.gender,
        speechRate,
      }).catch(() => null)
    : null;
  const openerDuration = friend.kind === 'TEACHER'
    ? null
    : openerTts?.durationSec ?? (friend.openerSec > 0 ? friend.openerSec : null);

  const initialMessages: Prisma.MessageCreateWithoutConversationInput[] = [
    {
      sender: friend.kind === 'TEACHER' ? 'EVA' : 'FRIEND',
      type: friend.kind === 'TEACHER' ? 'TEXT' : 'VOICE',
      textEn: openerEn,
      textZh: openerZh,
      audioUrl: openerTts?.audioUrl ?? null,
      durationSec: openerDuration,
      speechRate,
      createdAt: now,
    },
  ];

  return prisma.conversation.create({
    data: {
      userId,
      friendId,
      status: 'ACTIVE',
      isTemp: friend.kind === 'TEMP',
      isFirstSession,
      subtitlesExpanded,
      speechRate,
      shortReplies,
      evaReviewDueRound,
      starterChunkId,
      ...(sceneBrief ? { sceneBrief: sceneBrief as Prisma.InputJsonValue } : {}),
      unreadCount: 0,
      lastPreview: openerEn.slice(0, 120),
      lastMessageAt: now,
      targets: {
        create: targets.map((target) => ({
          chunkId: target.chunk.id,
          priority: target.priority,
          highlightInHint: target.highlightInHint,
        })),
      },
      messages: {
        create: initialMessages,
      },
    },
    include: {
      friend: true,
      messages: { orderBy: { createdAt: 'asc' } },
      targets: conversationTargets,
    },
  });
}

/** 更新用户连续开口天数（仅语音开口计入 streakDays） */
async function updateVoiceStreak(userId: string, now: Date): Promise<number> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { streakDays: true, lastSpokeDate: true, timezone: true },
  });
  if (!user) return 0;

  const tz = user.timezone || 'Asia/Shanghai';
  const todayStr = toDateStringInTz(now, tz);
  const todayDate = new Date(`${todayStr}T00:00:00Z`);

  if (user.lastSpokeDate) {
    const lastStr = user.lastSpokeDate.toISOString().slice(0, 10);
    if (lastStr === todayStr) return user.streakDays;

    const yesterdayStr = toDateStringInTz(new Date(now.getTime() - MS_PER_DAY), tz);
    const nextStreak = lastStr === yesterdayStr ? user.streakDays + 1 : 1;
    await prisma.user.update({
      where: { id: userId },
      data: { streakDays: nextStreak, lastSpokeDate: todayDate },
    });
    return nextStreak;
  }

  await prisma.user.update({
    where: { id: userId },
    data: { streakDays: 1, lastSpokeDate: todayDate },
  });
  return 1;
}

/** 触发 Eva 对比点评 + 次日剧情摘要 + 次日本地通知排期 */
export async function triggerEvaReviewAndFollowup(params: {
  userId: string;
  conversationId: string;
  semanticHitPhrases?: string[];
}) {
  const conversation = await prisma.conversation.findUnique({
    where: { id: params.conversationId },
    include: {
      user: true,
      friend: true,
      messages: { orderBy: { createdAt: 'asc' } },
      targets: { include: { chunk: true } },
    },
  });
  if (!conversation || conversation.userId !== params.userId) {
    throw new HttpError(404, 'CONVERSATION_NOT_FOUND', '会话不存在');
  }
  if (conversation.friend.kind === 'TEACHER') {
    throw new HttpError(400, 'INVALID_CONVERSATION', 'Eva 会话本身不需要生成聊后点评');
  }

  const transcript = conversation.messages
    .filter((m) => (m.sender === 'USER' || m.sender === 'FRIEND') && !m.blockedChinese && m.textEn)
    .map((m) => ({
      sender: m.sender as 'USER' | 'FRIEND',
      textEn: m.textEn ?? '',
    }));

  const targetChunks = conversation.targets.map((t) => ({
    canonicalForm: t.chunk.canonicalForm,
    zh: t.chunk.zh,
  }));

  const stateKey = { userId: params.userId, friendId: conversation.friendId };
  const previousState = await prisma.userFriendState.findUnique({ where: { userId_friendId: stateKey } });
  const userPersona = toUserPersonaContext(conversation.user);
  const output = await generateEvaReviewAndSummary({
    friendName: conversation.friend.name,
    friendRoleLabel: conversation.friend.roleLabel,
    circle: conversation.friend.circle,
    interactionMode: conversation.friend.interactionMode,
    transcript,
    targetChunks,
    semanticHits: params.semanticHitPhrases ?? [],
    previousMemory: previousState?.memorySummary,
    userPersona,
  });

  let updatedPersonaUser: User | null = null;
  if (
    output.globalMemoryNote ||
    output.extractedEnglishName ||
    (output.extractedInterests && output.extractedInterests.length > 0)
  ) {
    const patchRes = await applyPersonaPatchToUser(params.userId, {
      englishName: output.extractedEnglishName ?? undefined,
      interests: output.extractedInterests,
      globalMemoryNote: output.globalMemoryNote || undefined,
    }).catch(() => ({ updated: false as const, user: null }));
    if (patchRes.updated && patchRes.user) {
      updatedPersonaUser = patchRes.user;
    }
  }

  const now = new Date();
  const evaReview = await prisma.evaReview.create({
    data: {
      userId: params.userId,
      conversationId: conversation.id,
      youSaid: output.youSaid,
      nativeSays: output.nativeSays,
      recommendedPhrase: output.recommendedPhrase ?? null,
      comment: output.comment,
      storySummary: output.storySummary,
      rawJson: output.rawJson as Prisma.InputJsonValue,
    },
  });

  // 在置顶 Eva 会话中写入 1 句前后对比式点评（附带可精准一键收藏的核心词块）
  const evaFriend = await prisma.friend.findUnique({ where: { id: 'eva' } });
  let evaMessage: Message | null = null;
  if (evaFriend) {
    const evaConv = await getOrCreateConversation(params.userId, evaFriend.id);
    const reviewLines = [
      `【${conversation.friend.name} 对话复盘】`,
      `你刚才说："${output.youSaid}"`,
      `老外通常说："${output.nativeSays}"（${output.comment}）`,
    ];
    if (output.recommendedPhrase) {
      reviewLines.push(`推荐词块：${output.recommendedPhrase}`);
    }
    const reviewBody = reviewLines.join('\n');

    evaMessage = await prisma.message.create({
      data: {
        conversationId: evaConv.id,
        sender: 'EVA',
        type: 'TEXT',
        textEn: reviewBody,
      },
    });
    await prisma.conversation.update({
      where: { id: evaConv.id },
      data: {
        unreadCount: { increment: 1 },
        lastPreview: `${conversation.friend.name} 对话复盘：${output.nativeSays}`.slice(0, 120),
        lastMessageAt: now,
      },
    });
  }

  if (output.memoryNote) {
    const note = truncateChars(output.memoryNote.replace(/[；;]+/g, '，'), 40);
    await prisma.$transaction(async (tx) => {
      await tx.userFriendState.upsert({
        where: { userId_friendId: stateKey },
        create: { ...stateKey, lastUserReplyAt: now },
        update: {},
      });
      const [state] = await tx.$queryRaw<Array<{ id: string; memorySummary: string | null }>>`
        SELECT "id", "memorySummary" FROM "UserFriendState"
        WHERE "userId" = ${stateKey.userId} AND "friendId" = ${stateKey.friendId}
        FOR UPDATE
      `;
      await tx.userFriendState.update({
        where: { id: state.id },
        data: { memorySummary: mergeMemorySummary(note, state.memorySummary) },
      });
    });
  }

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: { evaReviewedAt: now },
  });

  // Eva 点评推荐的地道短语动态入库并收入「生词笔记」浅黄储备
  if (output.recommendedPhrase) {
    try {
      const ensured = await ensureChunkInDictionary(output.recommendedPhrase, {
        circle: conversation.friend.circle,
        sentenceEn: output.nativeSays,
        source: 'EVA_DYNAMIC',
      });
      if (ensured) {
        await collectChunk({
          userId: params.userId,
          chunkId: ensured.chunk.id,
          sourceType: 'EVA',
          sourceLabel: `Eva 点评 · ${conversation.friend.name}`,
        });
      }
    } catch {
      // 不阻断主点评流程
    }
  }

  // 全量好友均可触发剧情续接：首场对话顺带解锁完整状态，常规对话也安排 16~24h 自然跟进
  if (conversation.isFirstSession && !conversation.user.firstSessionDoneAt) {
    const unlockAt =
      conversation.user.fullListUnlockAt ?? new Date(now.getTime() + MS_PER_DAY);
    await prisma.user.update({
      where: { id: params.userId },
      data: {
        firstSessionDoneAt: now,
        fullListUnlockAt: unlockAt,
      },
    });
  }

  await prisma.proactiveMessage.updateMany({
    where: {
      userId: params.userId,
      friendId: conversation.friendId,
      kind: 'NEXT_DAY_FOLLOWUP',
      status: 'SCHEDULED',
    },
    data: { status: 'CANCELLED', skipReason: 'REPLACED_BY_NEW_REVIEW' },
  });

  const hoursAhead = conversation.isFirstSession ? 24 : 18;
  const scheduledAt = computeNextDayFollowupTime(now, conversation.user, hoursAhead);
  const followupSceneBrief = buildSceneBriefForTopic({
    friend: conversation.friend,
    user: userPersona,
    followupSummary: output.storySummary,
  });
  const nextDayFollowup = await prisma.proactiveMessage.create({
    data: {
      userId: params.userId,
      friendId: conversation.friendId,
      kind: 'NEXT_DAY_FOLLOWUP',
      status: 'SCHEDULED',
      basedOnSummary: output.storySummary,
      sourceReviewId: evaReview.id,
      localNotificationId: `ktalk-push-${evaReview.id}`,
      messageEn: output.nextDayFollowupEn,
      messageZh: output.nextDayFollowupZh,
      sceneBrief: followupSceneBrief as Prisma.InputJsonValue,
      targetChunkIds: conversation.targets.map((t) => t.chunkId),
      scheduledAt,
    },
    include: {
      friend: {
        select: { id: true, name: true, initial: true, roleLabel: true, accent: true },
      },
    },
  });

  return {
    evaReview,
    evaMessage,
    nextDayFollowup,
    updatedPersonaUser,
    aiMode: output.mode,
  };
}

/** 核心实战：发送消息（支持 VOICE/TEXT、ASR、纯中文拦截、两级短语命中、首轮定级、好友语音合成与 Eva 点评触发） */
export async function sendChatMessage(params: {
  userId: string;
  conversationId: string;
  inputMode: InputMode;
  text?: string;
  audioBase64?: string;
  audioFormat?: 'wav' | 'mp3' | 'm4a' | 'pcm' | 'ogg';
  durationSec?: number;
  usedCantSay?: boolean;
  cantSayLevel?: number;
  scaffoldAssisted?: boolean;
  awaitEva?: boolean;
}) {
  const now = new Date();
  const conversation = await prisma.conversation.findUnique({
    where: { id: params.conversationId },
    include: {
      user: true,
      friend: true,
      messages: { orderBy: { createdAt: 'desc' }, take: 20 },
      targets: { orderBy: { priority: 'desc' }, include: { chunk: true } },
    },
  });

  if (!conversation || conversation.userId !== params.userId) {
    throw new HttpError(404, 'CONVERSATION_NOT_FOUND', '会话不存在');
  }
  if (conversation.status === 'ARCHIVED') {
    throw new HttpError(400, 'CONVERSATION_ARCHIVED', '该临时会话已办结归档');
  }

  await enforceDailyAiQuota(conversation.user, 'chat', now);

  // 1) 仅在收到音频且没有转写文本时调用 ASR。
  let asrResult: Awaited<ReturnType<typeof transcribeAudio>> | null = null;
  let userText = (params.text ?? '').trim();
  if (params.inputMode === 'VOICE' && !userText && params.audioBase64?.trim()) {
    asrResult = await transcribeAudio({
      audioBase64: params.audioBase64,
      format: params.audioFormat,
      friendId: conversation.friendId,
    });
    userText = asrResult.text.trim();
  }

  if (!userText) {
    throw new HttpError(400, 'EMPTY_MESSAGE', '消息内容不能为空');
  }

  // 2) Eva · 英语老师随时答疑 + 顺手建档分支（允许中英文混输，不拦截中文）
  if (conversation.friend.kind === 'TEACHER') {
    const userMsg = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        sender: 'USER',
        type: 'TEXT',
        textEn: userText,
        inputMode: params.inputMode,
      },
    });

    const currentPersona = toUserPersonaContext(conversation.user);
    const personaPatch = await extractPersonaPatchWithAI({
      text: userText,
      source: 'EVA',
      currentPersona,
    }).catch(() => null);

    let updatedUser = conversation.user;
    let personaSavedSummary: string | null = null;
    if (personaPatch) {
      const saveRes = await applyPersonaPatchToUser(params.userId, personaPatch, {
        syncFocusCircle: true,
      }).catch(() => ({ updated: false as const, user: null }));
      if (saveRes.updated && saveRes.user) {
        updatedUser = saveRes.user;
        personaSavedSummary = buildEvaPersonaSummaryZh(saveRes.user);
      }
    }

    const evaHistory = [...conversation.messages]
      .reverse()
      .filter((m) => (m.sender === 'USER' || m.sender === 'EVA') && m.textEn)
      .map((m) => ({ sender: m.sender as 'USER' | 'EVA', textEn: m.textEn ?? '' }));

    const answer = await generateEvaAnswer({
      question: userText,
      history: evaHistory,
      systemPrompt: conversation.friend.systemPrompt,
      userPersona: toUserPersonaContext(updatedUser),
      personaSavedSummary,
    });

    const evaReply = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        sender: 'EVA',
        type: 'TEXT',
        textEn: answer.text,
      },
    });

    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        roundCount: { increment: 1 },
        lastPreview: answer.text.slice(0, 120),
        lastMessageAt: now,
      },
    });

    return {
      blockedChinese: false,
      userMessage: userMsg,
      friendMessage: evaReply,
      asr: asrResult,
      hits: [],
      semanticHits: [],
      inlineUpgrade: null,
      evaReview: null,
      evaReviewPending: false,
      archived: false,
      personaUpdated: Boolean(personaSavedSummary),
      updatedUser: personaSavedSummary ? updatedUser : null,
    };
  }

  // 3) 第一关：纯中文拦截（<10ms 本地检测，占比 > 60% 拦截并弹 Eva 柔和提醒）
  const chineseCheck = isChineseDominant(userText);
  if (chineseCheck.blocked) {
    const blockedMsg = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        sender: 'USER',
        type: params.inputMode === 'VOICE' ? 'VOICE' : 'TEXT',
        textEn: userText,
        inputMode: params.inputMode,
        blockedChinese: true,
      },
    });
    const tipMsg = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        sender: 'EVA',
        type: 'SYSTEM_TIP',
        textEn: EVA_CHINESE_INTERCEPT_TIP,
        textZh: EVA_CHINESE_INTERCEPT_TIP,
      },
    });

    return {
      blockedChinese: true,
      chineseRatio: chineseCheck.ratio,
      evaTip: EVA_CHINESE_INTERCEPT_TIP,
      suggestCantSay: true,
      userMessage: blockedMsg,
      tipMessage: tipMsg,
      friendMessage: null,
      asr: asrResult,
      hits: [],
      semanticHits: [],
      inlineUpgrade: null,
      evaReview: null,
      evaReviewPending: false,
      archived: false,
    };
  }

  const usedCantSay = Boolean(params.usedCantSay);
  const scaffoldAssisted =
    params.scaffoldAssisted !== undefined ? Boolean(params.scaffoldAssisted) : usedCantSay;
  const nextRound = conversation.roundCount + 1;

  // 4) 保存用户消息
  const userMessage = await prisma.message.create({
    data: {
      conversationId: conversation.id,
      sender: 'USER',
      type: params.inputMode === 'VOICE' ? 'VOICE' : 'TEXT',
      textEn: userText,
      durationSec: params.durationSec ?? asrResult?.durationSec ?? null,
      inputMode: params.inputMode,
      usedCantSay,
      cantSayLevel: params.cantSayLevel ?? null,
      scaffoldAssisted,
    },
  });

  // 语音输入计入连续开口天数
  if (params.inputMode === 'VOICE') {
    await updateVoiceStreak(params.userId, now);
  }

  // 5) 首周规则 4：第 1 轮实战定级，自动调整第 2 轮起好友语速（1.0x vs 0.88x）与句长
  let nextSpeechRate = conversation.speechRate;
  let nextShortReplies = conversation.shortReplies;
  let firstRoundGrade: FirstRoundGrade | null = conversation.firstRoundGrade;

  if (conversation.roundCount === 0 && !firstRoundGrade) {
    const smoothVoice = params.inputMode === 'VOICE' && !usedCantSay && !scaffoldAssisted;
    firstRoundGrade = smoothVoice ? 'VOICE_SMOOTH' : 'NEEDED_HELP';
    if (!smoothVoice) {
      nextSpeechRate = 0.88;
      nextShortReplies = true;
    } else {
      nextSpeechRate = 1.0;
      nextShortReplies = false;
    }
  }

  // 6) 两级短语命中检测：
  // 第一级：本地词形还原 + 滑动窗口匹配（目标考纲 + 用户储备/待激活词块）
  const reserveChunks = await prisma.userChunk.findMany({
    where: { userId: params.userId, memoryState: { in: ['RESERVE', 'DECAYING'] } },
    include: { chunk: true },
    take: 30,
  });

  const candidateMap = new Map<
    string,
    { id: string; canonicalForm: string; variants: string[] }
  >();
  for (const t of conversation.targets) {
    candidateMap.set(t.chunk.id, {
      id: t.chunk.id,
      canonicalForm: t.chunk.canonicalForm,
      variants: t.chunk.variants,
    });
  }
  for (const uc of reserveChunks) {
    if (!candidateMap.has(uc.chunk.id)) {
      candidateMap.set(uc.chunk.id, {
        id: uc.chunk.id,
        canonicalForm: uc.chunk.canonicalForm,
        variants: uc.chunk.variants,
      });
    }
  }

  const localHits = detectLocalChunkHits(userText, [...candidateMap.values()]);
  const hitChunkIds = new Set(localHits.map((h) => h.chunkId));
  const hitDetails: Array<{
    chunkId: string;
    canonicalForm: string;
    matchedText: string;
    voicePromoted: boolean;
    inputMode: InputMode;
    scaffoldAssisted: boolean;
  }> = [];

  for (const h of localHits) {
    await prisma.messageChunkHit.create({
      data: {
        messageId: userMessage.id,
        chunkId: h.chunkId,
        userId: params.userId,
        level: 'LOCAL',
        inputMode: params.inputMode,
        scaffoldAssisted,
        matchedText: h.matchedText,
      },
    });

    await prisma.conversationTarget.updateMany({
      where: { conversationId: conversation.id, chunkId: h.chunkId },
      data: { hit: true, hitAt: now },
    });

    const fsrsOutcome = await applyChatChunkHit({
      userId: params.userId,
      chunkId: h.chunkId,
      inputMode: params.inputMode,
      scaffoldAssisted,
      conversationId: conversation.id,
      messageId: userMessage.id,
      friendName: conversation.friend.name,
    });

    hitDetails.push({
      chunkId: h.chunkId,
      canonicalForm: h.canonicalForm,
      matchedText: h.matchedText,
      voicePromoted: fsrsOutcome.voicePromoted,
      inputMode: params.inputMode,
      scaffoldAssisted,
    });
  }

  // 第二级：语义等价兜底（未直接命中原词的目标考纲）
  const unhitTargets = conversation.targets
    .filter((t) => !t.hit && !hitChunkIds.has(t.chunkId))
    .map((t) => ({
      chunkId: t.chunkId,
      canonicalForm: t.chunk.canonicalForm,
      zh: t.chunk.zh,
    }));

  const syncEnrich = params.awaitEva === true;
  let semanticHits: Array<{ chunkId: string; canonicalForm: string; matchedText: string }> = [];
  if (syncEnrich) {
    semanticHits = await checkSemanticEquivalence({
      userText,
      unhitTargets,
    });

    for (const sh of semanticHits) {
      await prisma.messageChunkHit.create({
        data: {
          messageId: userMessage.id,
          chunkId: sh.chunkId,
          userId: params.userId,
          level: 'SEMANTIC',
          inputMode: params.inputMode,
          scaffoldAssisted,
          matchedText: sh.matchedText,
        },
      });
    }
  }

  // 7) 好友大模型回复 + 火山 TTS 语音合成
  const friendState = await prisma.userFriendState.findUnique({
    where: {
      userId_friendId: { userId: params.userId, friendId: conversation.friendId },
    },
  });

  const history = [...conversation.messages].reverse()
    .filter((m) => (m.sender === 'USER' || m.sender === 'FRIEND') && !m.blockedChinese && m.textEn)
    .map((m) => ({
      sender: m.sender as 'USER' | 'FRIEND',
      textEn: m.textEn ?? '',
    }));

  const lastOutreachAt = friendState?.lastOutreachAt;
  const turnsInScene = lastOutreachAt && lastOutreachAt > conversation.startedAt
    ? await prisma.message.count({
        where: { conversationId: conversation.id, sender: 'USER', blockedChinese: false, createdAt: { gte: lastOutreachAt } },
      })
    : nextRound;
  const sceneRound = conversation.isTemp ? Math.min(nextRound, 4) : ((Math.max(1, turnsInScene) - 1) % 5) + 1;

  const hiddenTargets = conversation.targets.map((t) => ({
    chunkId: t.chunkId,
    canonicalForm: t.chunk.canonicalForm,
    zh: t.chunk.zh,
    highlightInHint: t.highlightInHint,
    hit: t.hit || hitChunkIds.has(t.chunkId),
  }));

  const wordCount = userText.trim().split(/\s+/).filter(Boolean).length;
  const shouldCheckUpgrade = !scaffoldAssisted && wordCount >= 3;
  const lastFriendMessage = history.filter((h) => h.sender === 'FRIEND').pop()?.textEn ?? null;
  const userPersona = toUserPersonaContext(conversation.user);
  const currentSceneBrief =
    parseSceneBrief(conversation.sceneBrief) ??
    parseSceneBrief(conversation.friend.defaultSceneBrief);
  const hasFriendPersonaSignal = hasPersonaDisclosureSignal(userText, 'FRIEND');
  const shouldExtractFriendPersona =
    hasFriendPersonaSignal || conversation.friend.interactionMode === 'CASUAL';

  const runFriendPersonaExtraction = async (): Promise<{ updated: boolean; user: User | null }> => {
    if (!shouldExtractFriendPersona) return { updated: false, user: null };
    const patch = await extractPersonaPatchWithAI({
      text: userText,
      source: 'FRIEND',
      currentPersona: userPersona,
    }).catch(() => null);
    if (!patch) return { updated: false, user: null };
    const res = await applyPersonaPatchToUser(params.userId, patch, { syncFocusCircle: false }).catch(
      () => ({ updated: false as const, user: null }),
    );
    // 顺手把当轮聊到的关键个人近况沉淀到该好友的长期记忆（不必等到 6 轮 Eva 复盘）
    if (patch.globalMemoryNote?.trim()) {
      const note = truncateChars(patch.globalMemoryNote.replace(/[；;]+/g, '，'), 40);
      await prisma.userFriendState.upsert({
        where: { userId_friendId: { userId: params.userId, friendId: conversation.friendId } },
        create: {
          userId: params.userId,
          friendId: conversation.friendId,
          lastUserReplyAt: now,
          memorySummary: note,
        },
        update: {
          memorySummary: mergeMemorySummary(note, friendState?.memorySummary ?? null),
        },
      }).catch(() => undefined);
    }
    return { updated: res.updated, user: res.user };
  };

  const [aiReply, inlineUpgrade] = await Promise.all([
    generateFriendReply({
      friend: conversation.friend,
      history,
      userMessage: userText,
      round: sceneRound,
      shortReplies: nextShortReplies,
      hiddenTargets,
      userHits: localHits.map((h) => h.canonicalForm),
      memorySummary: friendState?.memorySummary,
      userPersona,
      sceneBrief: currentSceneBrief,
      // 仅在日常闲聊的第 2 轮温和触发 1 次资料卡缺口好奇心提问，绝不连环查户口
      allowCuriosityNudge: conversation.friend.interactionMode === 'CASUAL' && sceneRound === 2,
    }),
    syncEnrich && shouldCheckUpgrade
      ? detectInlineUpgrade({
          userText,
          circle: conversation.friend.circle,
          interactionMode: conversation.friend.interactionMode,
          userPersona,
          semanticHits: semanticHits.map((s) => ({
            canonicalForm: s.canonicalForm,
            zh: conversation.targets.find((t) => t.chunkId === s.chunkId)?.chunk.zh,
          })),
          lastFriendMessage,
        }).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (inlineUpgrade) {
    await prisma.message.update({
      where: { id: userMessage.id },
      data: { inlineUpgrade: inlineUpgrade as Prisma.InputJsonValue },
    }).catch(() => undefined);
  }

  let friendPersonaUpdated = false;
  let updatedUserAfterTurn: User | null = null;
  if (syncEnrich) {
    const extracted = await runFriendPersonaExtraction();
    friendPersonaUpdated = extracted.updated;
    updatedUserAfterTurn = extracted.user;
  }

  const tts = await synthesizeSpeech({
    text: aiReply.en,
    friendId: conversation.friend.id,
    voicePreset: conversation.friend.voicePreset,
    accent: conversation.friend.accent,
    gender: conversation.friend.gender,
    speechRate: nextSpeechRate,
  });

  const friendMessage = await prisma.message.create({
    data: {
      conversationId: conversation.id,
      sender: 'FRIEND',
      type: 'VOICE',
      textEn: aiReply.en,
      textZh: aiReply.zh,
      audioUrl: tts.audioUrl,
      durationSec: tts.durationSec,
      speechRate: nextSpeechRate,
    },
  });

  // 8) 临时会话确认安排后自动归档。
  const shouldArchiveTemp = conversation.isTemp && nextRound >= 4;
  let extraFriendMessage: Message | null = null;
  if (
    conversation.friend.kind === 'FRIEND' &&
    !nextShortReplies &&
    !shouldArchiveTemp &&
    sceneRound >= 2 && sceneRound <= 3 &&
    hiddenTargets.every((target) => target.hit)
  ) {
    const extra = pickNaturalFollowupText(
      conversation.friend.interactionMode === 'CASUAL' ? 'SOCIAL' : conversation.friend.circle,
      sceneRound,
    );
    if (extra) {
      extraFriendMessage = await prisma.message.create({
        data: {
          conversationId: conversation.id,
          sender: 'FRIEND',
          type: 'TEXT',
          textEn: extra.en,
          textZh: extra.zh,
        },
      });
    }
  }

  let archiveBarMessage: Message | null = null;
  if (shouldArchiveTemp) {
    archiveBarMessage = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        sender: 'SYSTEM',
        type: 'ARCHIVE_BAR',
        textEn: '事已办结 · 临时会话已自动归档',
        textZh: '事已办结 · 临时会话已自动归档',
      },
    });
  }

  // 首周规则 2：连续 3 轮未点「听不懂」后收起字幕；ZERO 零开口级别保持全程双语字幕
  const newNoHelpStreak = conversation.noHelpStreak + 1;
  const nextSubtitlesExpanded =
    conversation.user.speakLevel === 'ZERO'
      ? true
      : conversation.isFirstSession && newNoHelpStreak >= 3
        ? false
        : conversation.subtitlesExpanded;

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      roundCount: nextRound,
      noHelpStreak: newNoHelpStreak,
      subtitlesExpanded: nextSubtitlesExpanded,
      firstRoundGrade,
      speechRate: nextSpeechRate,
      shortReplies: nextShortReplies,
      status: shouldArchiveTemp ? 'ARCHIVED' : 'ACTIVE',
      archivedAt: shouldArchiveTemp ? now : null,
      lastPreview: (extraFriendMessage?.textEn ?? aiReply.en).slice(0, 120),
      lastMessageAt: now,
    },
  });

  await prisma.userFriendState.upsert({
    where: {
      userId_friendId: { userId: params.userId, friendId: conversation.friendId },
    },
    create: {
      userId: params.userId,
      friendId: conversation.friendId,
      lastUserReplyAt: now,
    },
    update: {
      lastUserReplyAt: now,
    },
  });

  // 9) Eva 对比点评触发判定：
  // - 新用户首场对话：满 3 轮自动触发
  // - 常规对话：每满 6 轮触发
  const shouldTriggerEva =
    conversation.friend.kind === 'FRIEND' &&
    (conversation.isFirstSession
      ? !conversation.evaReviewedAt && nextRound >= conversation.evaReviewDueRound
      : nextRound % 6 === 0);

  let evaReviewResult: Awaited<ReturnType<typeof triggerEvaReviewAndFollowup>> | null = null;
  let evaReviewPending = false;
  let enrichmentPending = false;

  if (syncEnrich) {
    if (shouldTriggerEva) {
      evaReviewResult = await triggerEvaReviewAndFollowup({
        userId: params.userId,
        conversationId: conversation.id,
        semanticHitPhrases: semanticHits.map((s) => s.canonicalForm),
      });
      if (evaReviewResult.updatedPersonaUser) {
        friendPersonaUpdated = true;
        updatedUserAfterTurn = evaReviewResult.updatedPersonaUser;
      }
    }
  } else if (unhitTargets.length > 0 || shouldCheckUpgrade || shouldTriggerEva || hasFriendPersonaSignal) {
    enrichmentPending = true;
    evaReviewPending = shouldTriggerEva;
    await savePostTurnEnrichment(userMessage.id, {
      userId: params.userId,
      conversationId: conversation.id,
      status: 'pending',
      inlineUpgrade: null,
      semanticHits: [],
      evaReview: null,
      nextDayFollowup: null,
      personaUpdated: false,
      updatedUser: null,
      updatedAt: Date.now(),
    });

    const targetLookup = conversation.targets;
    const friendCircle = conversation.friend.circle;
    const friendMode = conversation.friend.interactionMode;
    void (async () => {
      let asyncSemanticHits: Array<{ chunkId: string; canonicalForm: string; matchedText: string }> = [];
      let asyncUpgrade: InlineUpgrade | null = null;
      let asyncEva: Awaited<ReturnType<typeof triggerEvaReviewAndFollowup>> | null = null;
      let asyncPersonaUpdated = false;
      let asyncUpdatedUser: User | null = null;
      try {
        if (unhitTargets.length > 0) {
          asyncSemanticHits = await checkSemanticEquivalence({ userText, unhitTargets }).catch(() => []);
          for (const sh of asyncSemanticHits) {
            await prisma.messageChunkHit.create({
              data: {
                messageId: userMessage.id,
                chunkId: sh.chunkId,
                userId: params.userId,
                level: 'SEMANTIC',
                inputMode: params.inputMode,
                scaffoldAssisted,
                matchedText: sh.matchedText,
              },
            }).catch(() => undefined);
          }
        }

        const [upgradeRes, evaRes, personaRes] = await Promise.all([
          shouldCheckUpgrade
            ? detectInlineUpgrade({
                userText,
                circle: friendCircle,
                interactionMode: friendMode,
                userPersona,
                semanticHits: asyncSemanticHits.map((s) => ({
                  canonicalForm: s.canonicalForm,
                  zh: targetLookup.find((t) => t.chunkId === s.chunkId)?.chunk.zh,
                })),
                lastFriendMessage,
              }).catch(() => null)
            : Promise.resolve(null),
          shouldTriggerEva
            ? triggerEvaReviewAndFollowup({
                userId: params.userId,
                conversationId: conversation.id,
                semanticHitPhrases: asyncSemanticHits.map((s) => s.canonicalForm),
              }).catch((err) => {
                console.error('[chat.sendChatMessage] 异步生成 Eva 点评失败:', err);
                return null;
              })
            : Promise.resolve(null),
          runFriendPersonaExtraction(),
        ]);
        asyncUpgrade = upgradeRes;
        asyncEva = evaRes;
        if (asyncUpgrade) {
          await prisma.message.update({
            where: { id: userMessage.id },
            data: { inlineUpgrade: asyncUpgrade as Prisma.InputJsonValue },
          }).catch(() => undefined);
        }
        if (evaRes?.updatedPersonaUser) {
          asyncPersonaUpdated = true;
          asyncUpdatedUser = evaRes.updatedPersonaUser;
        } else if (personaRes.updated && personaRes.user) {
          asyncPersonaUpdated = true;
          asyncUpdatedUser = personaRes.user;
        }
      } finally {
        await savePostTurnEnrichment(userMessage.id, {
          userId: params.userId,
          conversationId: conversation.id,
          status: 'ready',
          inlineUpgrade: asyncUpgrade,
          semanticHits: asyncSemanticHits,
          evaReview: asyncEva?.evaReview
            ? {
                id: asyncEva.evaReview.id,
                youSaid: asyncEva.evaReview.youSaid,
                nativeSays: asyncEva.evaReview.nativeSays,
                recommendedPhrase: asyncEva.evaReview.recommendedPhrase,
                comment: asyncEva.evaReview.comment,
                storySummary: asyncEva.evaReview.storySummary,
              }
            : null,
          nextDayFollowup: asyncEva?.nextDayFollowup ?? null,
          personaUpdated: asyncPersonaUpdated,
          updatedUser: asyncUpdatedUser,
          updatedAt: Date.now(),
        });
      }
    })();
  } else if (shouldExtractFriendPersona) {
    void runFriendPersonaExtraction();
  }

  return {
    blockedChinese: false,
    userMessage,
    friendMessage,
    extraFriendMessage,
    archiveBarMessage,
    asr: asrResult,
    tts,
    hits: hitDetails,
    semanticHits,
    inlineUpgrade,
    roundCount: nextRound,
    speechRate: nextSpeechRate,
    shortReplies: nextShortReplies,
    firstRoundGrade,
    subtitlesExpanded: nextSubtitlesExpanded,
    archived: shouldArchiveTemp,
    evaReview: evaReviewResult?.evaReview ?? null,
    nextDayFollowup: evaReviewResult?.nextDayFollowup ?? null,
    evaReviewPending,
    enrichmentPending,
    personaUpdated: friendPersonaUpdated,
    updatedUser: updatedUserAfterTurn,
  };
}

/** 点击「听不懂」：重置连续不求助计数、返回原文译文并建议 0.85x 慢速重播 + 1 处连读/弱读提示 */
export async function markMessageHelpTapped(
  userId: string,
  conversationId: string,
  messageId: string,
) {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: {
      friend: true,
      messages: { where: { id: messageId } },
    },
  });
  if (!conversation || conversation.userId !== userId) {
    throw new HttpError(404, 'CONVERSATION_NOT_FOUND', '会话不存在');
  }
  const msg = conversation.messages[0];
  if (!msg) {
    throw new HttpError(404, 'MESSAGE_NOT_FOUND', '消息不存在');
  }

  const linkingTip =
    (msg.linkingTip as Awaited<ReturnType<typeof detectLinkingTip>> | null) ??
    (await detectLinkingTip(msg.textEn ?? '').catch(() => null));

  await Promise.all([
    prisma.message.update({
      where: { id: msg.id },
      data: {
        helpTapped: true,
        ...(linkingTip ? { linkingTip: linkingTip as Prisma.InputJsonValue } : {}),
      },
    }),
    prisma.conversation.update({
      where: { id: conversation.id },
      data: { noHelpStreak: 0 },
    }),
  ]);

  // 将该条句子里出现的目标词块自动登记一次曝光（仅未接触时可随时点查收藏）
  return {
    messageId: msg.id,
    textEn: msg.textEn,
    textZh: msg.textZh,
    replayRate: 0.85,
    linkingTip,
  };
}

/** 获取「不会说」3 档梯度提示，并严格遵循 fadingStage 撤梯子高亮控制 */
export async function getCantSayHints(userId: string, conversationId: string) {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: {
      user: true,
      friend: true,
      messages: {
        where: { sender: 'FRIEND', textEn: { not: null } },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
      targets: {
        include: { chunk: true },
        orderBy: [{ hit: 'asc' }, { priority: 'desc' }],
      },
    },
  });
  if (!conversation || conversation.userId !== userId) {
    throw new HttpError(404, 'CONVERSATION_NOT_FOUND', '会话不存在');
  }

  const activeTarget = conversation.targets[0] ?? null;
  let highlightInHint = activeTarget?.highlightInHint ?? true;
  if (activeTarget) {
    const uc = await prisma.userChunk.findUnique({
      where: { userId_chunkId: { userId, chunkId: activeTarget.chunkId } },
      select: { fadingStage: true, scaffoldAssisted: true },
    });
    if (uc) {
      highlightInHint = uc.fadingStage === 0 && !uc.scaffoldAssisted && activeTarget.highlightInHint;
    }
  }

  const starterOptions = parseStarterOptions(conversation.friend.starterOptions);
  const lastFriendMessage =
    conversation.messages[0]?.textEn ?? conversation.friend.openerEn;

  const hints = await generateCantSayHints({
    friend: {
      name: conversation.friend.name,
      roleLabel: conversation.friend.roleLabel,
      circle: conversation.friend.circle,
      interactionMode: conversation.friend.interactionMode,
      starterOptions,
    },
    lastFriendMessage,
    target: activeTarget
      ? {
          chunkId: activeTarget.chunk.id,
          canonicalForm: activeTarget.chunk.canonicalForm,
          zh: activeTarget.chunk.zh,
          exampleEn: activeTarget.chunk.exampleEn,
          highlightInHint,
        }
      : null,
    speakLevel: conversation.user.speakLevel,
    userPersona: toUserPersonaContext(conversation.user),
    sceneBrief:
      parseSceneBrief(conversation.sceneBrief) ??
      parseSceneBrief(conversation.friend.defaultSceneBrief),
  });

  return {
    conversationId: conversation.id,
    fadingApplied: !highlightInHint,
    ...hints,
  };
}

/** 「中文嘴替」：结合当前对话上下文，把中文表达意图转为 1 个核心词块 + 2 条地道口语回复 */
export async function translateConversationIntent(
  userId: string,
  conversationId: string,
  intentZh: string,
) {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: {
      user: true,
      friend: true,
      messages: {
        where: { blockedChinese: false, textEn: { not: null } },
        orderBy: { createdAt: 'desc' },
        take: 8,
      },
      targets: {
        where: { hit: false },
        include: { chunk: true },
        orderBy: { priority: 'desc' },
        take: 1,
      },
    },
  });
  if (!conversation || conversation.userId !== userId) {
    throw new HttpError(404, 'CONVERSATION_NOT_FOUND', '会话不存在');
  }

  await enforceDailyAiQuota(conversation.user, 'assist');

  const history = [...conversation.messages]
    .reverse()
    .filter((m) => (m.sender === 'USER' || m.sender === 'FRIEND') && m.textEn)
    .slice(-6)
    .map((m) => ({
      sender: m.sender as 'USER' | 'FRIEND',
      textEn: m.textEn ?? '',
    }));

  const activeTarget = conversation.targets[0]?.chunk
    ? {
        canonicalForm: conversation.targets[0].chunk.canonicalForm,
        zh: conversation.targets[0].chunk.zh,
      }
    : null;

  const result = await translateChineseIntent({
    intentZh,
    friend: {
      name: conversation.friend.name,
      roleLabel: conversation.friend.roleLabel,
      circle: conversation.friend.circle,
      interactionMode: conversation.friend.interactionMode,
    },
    history,
    activeTarget,
    userPersona: toUserPersonaContext(conversation.user),
    sceneBrief:
      parseSceneBrief(conversation.sceneBrief) ??
      parseSceneBrief(conversation.friend.defaultSceneBrief),
    speakLevel: conversation.user.speakLevel,
  });

  return {
    conversationId: conversation.id,
    intentZh: intentZh.trim(),
    mode: result.mode,
    chunk: result.chunk,
    options: result.options,
  };
}

export type DeliveredProactiveItem = {
  proactiveId: string;
  conversationId: string;
  messageId: string;
  friend: {
    id: string;
    name: string;
    initial: string;
    roleLabel: string;
    accent: Friend['accent'];
    kind: Friend['kind'];
    city: string | null;
  };
  message: {
    id: string;
    textEn: string;
    textZh: string | null;
    durationSec: number;
    audioUrl: string | null;
    createdAt: Date;
  };
};

/** 投递到期的次日续接 / 导演引擎主动来信（写入对应好友对话并更新未读数；新好友不重复写入默认开场语） */
export async function deliverDueProactiveMessages(
  userId: string,
  options: { forceId?: string; now?: Date; skipDnd?: boolean } = {},
) {
  const now = options.now ?? new Date();
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new HttpError(404, 'USER_NOT_FOUND', '用户不存在');

  const items = await prisma.proactiveMessage.findMany({
    where: options.forceId
      ? { id: options.forceId, userId, status: 'SCHEDULED' }
      : { userId, status: 'SCHEDULED', scheduledAt: { lte: now } },
    include: { friend: true },
    orderBy: { scheduledAt: 'asc' },
  });

  const delivered: DeliveredProactiveItem[] = [];
  const skipped: Array<{ proactiveId: string; reason: string }> = [];

  let unreadFriendConvs = await prisma.conversation.count({
    where: {
      userId,
      status: 'ACTIVE',
      unreadCount: { gt: 0 },
      friend: { kind: { in: ['FRIEND', 'TEMP'] } },
    },
  });

  for (const item of items) {
    if (!options.forceId && !options.skipDnd && isWithinDndWindow(now, user)) {
      skipped.push({ proactiveId: item.id, reason: '处于夜间免打扰窗口' });
      continue;
    }

    // 投递前复查用户最新资料卡门禁：若用户已切换定位且该好友不再允许主动来信，则自动取消旧排期
    if (!options.forceId && !isFriendAllowedForPersonaOutreach(item.friend, user)) {
      await prisma.proactiveMessage.update({
        where: { id: item.id },
        data: { status: 'CANCELLED', skipReason: 'PERSONA_CHANGED' },
      });
      skipped.push({ proactiveId: item.id, reason: '用户资料定位已调整，自动取消旧排期' });
      continue;
    }

    const existingConv = await prisma.conversation.findFirst({
      where: { userId, friendId: item.friendId, status: 'ACTIVE' },
      orderBy: { updatedAt: 'desc' },
    });

    // 投递前复查未读好友 ≥2 防骚扰红线（已有未读会话续发同一好友不增加未读会话数）
    const willAddUnreadConv = !existingConv || existingConv.unreadCount === 0;
    if (!options.forceId && willAddUnreadConv && unreadFriendConvs >= 2) {
      skipped.push({ proactiveId: item.id, reason: '当前未读好友已达 2 位，暂缓投递防打扰' });
      continue;
    }

    const en = item.messageEn || item.friend.openerEn;
    const zh = item.messageZh || item.friend.openerZh || null;
    const isZeroLevel = user.speakLevel === 'ZERO';
    const speechRate = existingConv?.speechRate ?? (isZeroLevel ? 0.88 : 1.0);
    const shortReplies = existingConv?.shortReplies ?? isZeroLevel;
    const subtitlesExpanded = existingConv?.subtitlesExpanded ?? isZeroLevel;
    const brief =
      parseSceneBrief(item.sceneBrief) ??
      buildSceneBriefForTopic({
        friend: item.friend,
        user: toUserPersonaContext(user),
        followupSummary: item.kind === 'NEXT_DAY_FOLLOWUP' ? item.basedOnSummary : null,
      });
    const tts = await synthesizeSpeech({
      text: en,
      friendId: item.friend.id,
      voicePreset: item.friend.voicePreset,
      accent: item.friend.accent,
      gender: item.friend.gender,
      speechRate,
    });

    let convId: string;
    let msg: Message;

    if (!existingConv) {
      const created = await prisma.conversation.create({
        data: {
          userId,
          friendId: item.friendId,
          status: 'ACTIVE',
          isTemp: item.friend.kind === 'TEMP',
          isFirstSession: false,
          subtitlesExpanded,
          speechRate,
          shortReplies,
          evaReviewDueRound: 6,
          sceneBrief: brief as Prisma.InputJsonValue,
          unreadCount: 1,
          lastPreview: en.slice(0, 120),
          lastMessageAt: now,
          messages: {
            create: [
              {
                sender: 'FRIEND',
                type: 'VOICE',
                textEn: en,
                textZh: zh,
                audioUrl: tts.audioUrl,
                durationSec: tts.durationSec,
                speechRate,
                createdAt: now,
              },
            ],
          },
        },
        include: { messages: { where: { type: 'VOICE' }, take: 1, orderBy: { createdAt: 'desc' } } },
      });
      convId = created.id;
      msg = created.messages[0];

      if (item.friend.kind !== 'TEACHER') {
        const targets = await selectHiddenTargets(userId, item.friend, { limit: 2 });
        if (targets.length > 0) {
          await prisma.conversationTarget.createMany({
            data: targets.map((t) => ({
              conversationId: convId,
              chunkId: t.chunk.id,
              priority: t.priority,
              highlightInHint: t.highlightInHint,
            })),
            skipDuplicates: true,
          });
        }
      }
    } else {
      convId = existingConv.id;
      msg = await prisma.message.create({
        data: {
          conversationId: convId,
          sender: 'FRIEND',
          type: 'VOICE',
          textEn: en,
          textZh: zh,
          audioUrl: tts.audioUrl,
          durationSec: tts.durationSec,
          speechRate,
          createdAt: now,
        },
      });

      await prisma.conversation.update({
        where: { id: convId },
        data: {
          sceneBrief: brief as Prisma.InputJsonValue,
          unreadCount: { increment: 1 },
          lastPreview: en.slice(0, 120),
          lastMessageAt: now,
        },
      });
    }

    await prisma.userFriendState.upsert({
      where: { userId_friendId: { userId, friendId: item.friendId } },
      create: {
        userId,
        friendId: item.friendId,
        lastOutreachAt: now,
      },
      update: {
        lastOutreachAt: now,
      },
    });

    await prisma.proactiveMessage.update({
      where: { id: item.id },
      data: {
        status: 'DELIVERED',
        deliveredAt: now,
      },
    });

    if (item.targetChunkIds.length) {
      await pinConversationTargets(convId, item.targetChunkIds);
    }

    if (willAddUnreadConv) {
      unreadFriendConvs += 1;
    }

    delivered.push({
      proactiveId: item.id,
      conversationId: convId,
      messageId: msg.id,
      friend: {
        id: item.friend.id,
        name: item.friend.name,
        initial: item.friend.initial,
        roleLabel: item.friend.roleLabel,
        accent: item.friend.accent,
        kind: item.friend.kind,
        city: item.friend.city,
      },
      message: {
        id: msg.id,
        textEn: en,
        textZh: zh,
        durationSec: tts.durationSec,
        audioUrl: tts.audioUrl,
        createdAt: msg.createdAt,
      },
    });
  }

  return { delivered, skipped };
}

async function acquirePulseLock(userId: string): Promise<boolean> {
  try {
    if (redis.status === 'wait') await redis.connect();
    if (redis.status !== 'ready') return true;
    const res = await redis.set(`ktalk:pulse-lock:${userId}`, '1', 'EX', 5, 'NX');
    return res === 'OK';
  } catch {
    return true;
  }
}

/**
 * 站内热情脉冲：
 * 1. 先投递到期主动来信（站内活跃忽略夜间免打扰拦截）
 * 2. 若无到期来信，实时评估并投递 1 条站内新来信（无破冰门槛，不同好友来信本身即可帮助破冰）
 * 3. 若后台锁屏推送队列为空，预排 1 条数小时后的 PUSH 通知
 */
export async function runProactivePulse(
  userId: string,
  params: {
    trigger: OutreachTrigger;
    excludeFriendId?: string;
    referrerFriendId?: string;
    focusChunkId?: string;
  },
) {
  const locked = await acquirePulseLock(userId);
  if (!locked) {
    return { delivered: [] as DeliveredProactiveItem[], scheduledPush: [] };
  }

  const now = new Date();
  let delivered: DeliveredProactiveItem[] = [];

  const dueRes = await deliverDueProactiveMessages(userId, { now, skipDnd: true });
  delivered = dueRes.delivered;

  if (delivered.length === 0) {
    const evalRes = await evaluateEngagementOutreach(userId, {
      channel: 'IN_APP',
      trigger: params.trigger,
      excludeFriendId: params.excludeFriendId,
      referrerFriendId: params.referrerFriendId,
      focusChunkId: params.focusChunkId,
      now,
    });
    if (evalRes.scheduled) {
      const immediateRes = await deliverDueProactiveMessages(userId, {
        forceId: evalRes.proactive.id,
        now,
        skipDnd: true,
      });
      delivered = immediateRes.delivered;
    }
  }

  const upcomingPush = await prisma.proactiveMessage.findMany({
    where: {
      userId,
      status: 'SCHEDULED',
      localNotificationId: { not: null },
      scheduledAt: { gt: now },
    },
    orderBy: { scheduledAt: 'asc' },
    include: {
      friend: {
        select: { id: true, name: true, initial: true, roleLabel: true, accent: true },
      },
    },
    take: 5,
  });

  let scheduledPush = upcomingPush;
  if (scheduledPush.length === 0) {
    const pushEval = await evaluateEngagementOutreach(userId, {
      channel: 'PUSH',
      trigger: 'DIRECTOR_REVIEW',
      excludeFriendId: params.excludeFriendId,
      scheduleAheadHours: 5,
      now,
    });
    if (pushEval.scheduled) {
      scheduledPush = await prisma.proactiveMessage.findMany({
        where: {
          userId,
          status: 'SCHEDULED',
          localNotificationId: { not: null },
          scheduledAt: { gt: now },
        },
        orderBy: { scheduledAt: 'asc' },
        include: {
          friend: {
            select: { id: true, name: true, initial: true, roleLabel: true, accent: true },
          },
        },
        take: 5,
      });
    }
  }

  return { delivered, scheduledPush };
}

export async function collectChunkFromChat(
  userId: string,
  chunkId?: string,
  canonicalForm?: string,
  friendName?: string,
) {
  return collectChunk({
    userId,
    chunkId,
    canonicalForm,
    sourceType: 'CHAT',
    sourceLabel: friendName ? `对话听读 · ${friendName}` : '对话听读',
  });
}
