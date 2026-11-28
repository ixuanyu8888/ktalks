import { Prisma } from '@prisma/client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { prisma } from '../db.js';
import { issueAuthToken, requireUser, resolveUserId } from '../lib/auth.js';
import { HttpError, nextDayMidnightCN, parseOrThrow, parseStarterOptions, toDateStringInTz } from '../lib/http.js';
import { getOrCreateConversation } from '../services/chat.js';
import { getNotebookStats, reviewChunk } from '../services/fsrs.js';
import {
  buildSceneBriefForTopic,
  INTEREST_PRESETS,
  isFriendAllowedForPersonaOutreach,
  MAX_PROFILE_INTERESTS,
  pickPreferredTrackForUser,
  syncCircleAndPersona,
  toUserPersonaContext,
} from '../services/persona.js';

const PersonaTypeEnum = z.enum(['DAILY_DOMESTIC', 'GENERAL_WORK', 'TRADE_GLOBAL', 'ABROAD_PREP']);
const ProfileInterestsSchema = z.array(z.string().trim().min(1).max(20))
  .min(1, '请至少选一个日常兴趣')
  .max(INTEREST_PRESETS.length + MAX_PROFILE_INTERESTS + 1);
const BasicProfileSchema = z.object({
  gender: z.enum(['MALE', 'FEMALE', 'OTHER']).nullable().default(null),
  city: z.string().trim().max(40).default(''),
  occupation: z.string().trim().max(40).default(''),
  recentPlan: z.string().trim().max(80).default(''),
  customInterest: z.string().trim().max(20).default(''),
});
const HHMM_REGEX = /^([01]?\d|2[0-3]):[0-5]\d$/;

function formatHHMM(value: string): string {
  const [hourStr, minStr] = value.trim().split(':');
  return `${String(Number(hourStr)).padStart(2, '0')}:${minStr}`;
}

function normalizeReminderTimes(times: string[]): string[] {
  const unique = new Set(times.map(formatHHMM));
  return Array.from(unique).sort((a, b) => a.localeCompare(b)).slice(0, 8);
}

const LoginBodySchema = z.object({
  inviteCode: z.string().trim().min(2).max(32).optional(),
  phone: z.string().trim().min(6).max(20).optional(),
  nickname: z.string().trim().min(1).max(30).optional(),
});

const UpdatePreferencesSchema = z.object({
  nickname: z.string().trim().min(1).max(30).optional(),
  avatarInitial: z.string().trim().min(1).max(4).optional(),
  focusCircle: z.enum(['TRADE', 'LIFE', 'SOCIAL']).optional(),
  speakLevel: z.enum(['STUCK', 'STIFF', 'ZERO']).optional(),
  englishName: z.string().trim().max(24).nullable().optional(),
  personaType: PersonaTypeEnum.nullable().optional(),
  interests: ProfileInterestsSchema.optional(),
  personaBio: z.string().trim().max(160).nullable().optional(),
  basicProfile: BasicProfileSchema.optional(),
  globalMemory: z.string().trim().max(240).nullable().optional(),
  reminderEnabled: z.boolean().optional(),
  reminderTime: z.string().regex(HHMM_REGEX, '格式应为 HH:mm').optional(),
  reminderTimes: z.array(z.string().regex(HHMM_REGEX, '格式应为 HH:mm')).min(1, '至少保留 1 个提醒时间').max(8, '每天最多设置 8 次提醒').optional(),
  dndEnabled: z.boolean().optional(),
  dndStart: z.string().regex(/^\d{1,2}:\d{2}$/, '格式应为 HH:mm').optional(),
  dndEnd: z.string().regex(/^\d{1,2}:\d{2}$/, '格式应为 HH:mm').optional(),
  theme: z.enum(['SYSTEM', 'LIGHT', 'DARK']).optional(),
  timezone: z.string().min(2).max(60).optional(),
  micPermissionGranted: z.boolean().optional(),
});

const OnboardingBodySchema = z.object({
  focusCircle: z.enum(['TRADE', 'LIFE', 'SOCIAL']),
  speakLevel: z.enum(['STUCK', 'STIFF', 'ZERO']).optional(),
  englishName: z.string().trim().min(1).max(24),
  personaType: PersonaTypeEnum,
  interests: ProfileInterestsSchema,
  customInterest: BasicProfileSchema.shape.customInterest.removeDefault().optional(),
  personaBio: z.string().trim().max(160).optional(),
  micPermissionAsked: z.boolean().optional(),
  micPermissionGranted: z.boolean().optional(),
  sandboxMastered: z.boolean().optional(),
  sandboxInputMode: z.enum(['VOICE', 'TEXT']).optional(),
  starterFriendId: z.string().min(1).optional(),
});

function computeIsFullListUnlocked(user: {
  firstSessionDoneAt: Date | null;
  fullListUnlockAt: Date | null;
}, now = new Date()): boolean {
  if (user.fullListUnlockAt && now.getTime() >= user.fullListUnlockAt.getTime()) {
    return true;
  }
  return false;
}

export async function userRoutes(app: FastifyInstance) {
  /** 内测快速登录（邀请码 / 手机号），免接支付 */
  app.post('/api/auth/login', async (req) => {
    const body = parseOrThrow(LoginBodySchema, req.body ?? {});
    if (!body.inviteCode && !body.phone) {
      throw new HttpError(400, 'LOGIN_CREDENTIALS_REQUIRED', '请填写内测邀请码或手机号');
    }

    let inviteId: string | null = null;
    if (body.inviteCode) {
      const code = await prisma.inviteCode.findUnique({
        where: { code: body.inviteCode.toUpperCase() },
      });
      if (!code) {
        throw new HttpError(400, 'INVALID_INVITE_CODE', '邀请码不存在，内测体验码可填 KTALK2026');
      }
      if (code.expiresAt && code.expiresAt.getTime() < Date.now()) {
        throw new HttpError(400, 'INVITE_CODE_EXPIRED', '该邀请码已过期');
      }
      if (code.usedCount >= code.maxUses) {
        throw new HttpError(400, 'INVITE_CODE_LIMIT', '该邀请码已达使用上限');
      }
      inviteId = code.id;
    }

    if (body.phone) {
      const existing = await prisma.user.findUnique({ where: { phone: body.phone } });
      if (existing) {
        return { user: existing, userId: existing.id, token: issueAuthToken(existing.id) };
      }
      if (!inviteId) {
        throw new HttpError(400, 'INVITE_CODE_REQUIRED', '新手机号注册需要填写内测邀请码（体验码 KTALK2026）');
      }
      const created = await prisma.user.create({
        data: {
          phone: body.phone,
          nickname: body.nickname ?? '开聊学员',
          inviteCodeId: inviteId,
        },
      });
      await prisma.inviteCode.update({
        where: { id: inviteId },
        data: { usedCount: { increment: 1 } },
      });
      return { user: created, userId: created.id, token: issueAuthToken(created.id) };
    }

    // 仅使用通用内测邀请码 KTALK2026 时直接复用 demo_user，方便快速体验
    if (body.inviteCode?.toUpperCase() === 'KTALK2026') {
      const demo = await requireUser('demo_user');
      return { user: demo, userId: demo.id, token: issueAuthToken(demo.id) };
    }

    const created = await prisma.user.create({
      data: {
        nickname: body.nickname ?? '开聊学员',
        inviteCodeId: inviteId,
      },
    });
    if (inviteId) {
      await prisma.inviteCode.update({
        where: { id: inviteId },
        data: { usedCount: { increment: 1 } },
      });
    }
    return { user: created, userId: created.id, token: issueAuthToken(created.id) };
  });

  /** 获取当前用户信息、系统偏好、「我」页三项核心统计、首周状态 */
  app.get('/api/user/me', async (req) => {
    const userId = resolveUserId(req);
    const user = await requireUser(userId);
    const now = new Date();

    const [stats, starter] = await Promise.all([
      getNotebookStats(userId),
      prisma.circleStarter.findUnique({
        where: { circle: user.focusCircle },
        include: {
          chunk: true,
          friend: { select: { id: true, name: true, initial: true, roleLabel: true, accent: true } },
        },
      }),
    ]);

    return {
      user,
      stats: {
        reserveTotal: stats.reserveTotal,
        masteredTotal: stats.masteredTotal,
        voiceMasteredTotal: stats.voiceMasteredTotal,
        streakDays: stats.streakDays,
        celebrationText: stats.celebrationText,
      },
      firstWeek: {
        micPermissionAsked: Boolean(user.micPermissionAskedAt),
        micPermissionGranted: user.micPermissionGranted,
        firstSessionDone: Boolean(user.firstSessionDoneAt),
        fullListUnlockAt: user.fullListUnlockAt,
        isFullListUnlocked: computeIsFullListUnlocked(user, now),
      },
      circleStarter: starter,
    };
  });

  const handleUpdatePreferences = async (req: FastifyRequest) => {
    const body = parseOrThrow(UpdatePreferencesSchema, req.body ?? {});
    const userId = resolveUserId(req);
    const existing = await requireUser(userId);

    const hasPersonaPatch =
      body.englishName !== undefined ||
      body.personaType !== undefined ||
      body.focusCircle !== undefined ||
      body.interests !== undefined ||
      body.personaBio !== undefined ||
      body.basicProfile !== undefined ||
      body.globalMemory !== undefined;

    const cleanEnglishName =
      body.englishName !== undefined ? (body.englishName?.trim() || null) : undefined;
    const synced = syncCircleAndPersona(
      { personaType: body.personaType, focusCircle: body.focusCircle },
      existing,
    );
    const targetCircle = synced.focusCircle;
    const targetPersonaType = synced.personaType;

    const normalizedReminderTimes = body.reminderTimes !== undefined
      ? normalizeReminderTimes(body.reminderTimes)
      : body.reminderTime !== undefined
        ? [formatHHMM(body.reminderTime)]
        : undefined;

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(body.nickname !== undefined ? { nickname: body.nickname } : {}),
        ...(body.avatarInitial !== undefined ? { avatarInitial: body.avatarInitial } : {}),
        ...(targetCircle !== undefined ? { focusCircle: targetCircle } : {}),
        ...(body.speakLevel !== undefined ? { speakLevel: body.speakLevel } : {}),
        ...(cleanEnglishName !== undefined ? { englishName: cleanEnglishName } : {}),
        ...(cleanEnglishName && body.nickname === undefined && ['开聊学员', '内测体验账号'].includes(existing.nickname)
          ? {
              nickname: cleanEnglishName,
              avatarInitial: Array.from(cleanEnglishName)[0]?.toUpperCase() ?? existing.avatarInitial,
            }
          : {}),
        ...(targetPersonaType !== undefined ? { personaType: targetPersonaType } : {}),
        ...(body.interests !== undefined
          ? { interests: Array.from(new Set(body.interests)) }
          : {}),
        ...(body.personaBio !== undefined ? { personaBio: body.personaBio?.trim() || null } : {}),
        ...(body.basicProfile !== undefined ? { basicProfile: body.basicProfile } : {}),
        ...(body.globalMemory !== undefined ? { globalMemory: body.globalMemory?.trim() || null } : {}),
        ...(hasPersonaPatch ? { personaUpdatedAt: new Date() } : {}),
        ...(body.reminderEnabled !== undefined ? { reminderEnabled: body.reminderEnabled } : {}),
        ...(normalizedReminderTimes !== undefined
          ? {
              reminderTime: normalizedReminderTimes[0],
              reminderTimes: normalizedReminderTimes,
            }
          : {}),
        ...(body.dndEnabled !== undefined ? { dndEnabled: body.dndEnabled } : {}),
        ...(body.dndStart !== undefined ? { dndStart: body.dndStart } : {}),
        ...(body.dndEnd !== undefined ? { dndEnd: body.dndEnd } : {}),
        ...(body.theme !== undefined ? { theme: body.theme } : {}),
        ...(body.timezone !== undefined ? { timezone: body.timezone } : {}),
        ...(body.micPermissionGranted !== undefined
          ? {
              micPermissionAskedAt: new Date(),
              micPermissionGranted: body.micPermissionGranted,
            }
          : {}),
      },
    });

    // 1) 定位或圈层变更：按新资料卡自动切到最匹配的句型主线（如通用职场 -> 日常开会与进度对齐）
    if (targetCircle !== undefined || targetPersonaType !== undefined) {
      const allTracks = await prisma.sentenceTrack.findMany({
        orderBy: { sortOrder: 'asc' },
        select: { id: true, title: true, circle: true, sortOrder: true },
      });
      const preferredTrack = pickPreferredTrackForUser(allTracks, updated);
      if (preferredTrack) {
        await prisma.userTrack.updateMany({ where: { userId }, data: { isActive: false } });
        await prisma.userTrack.upsert({
          where: { userId_trackId: { userId, trackId: preferredTrack.id } },
          create: { userId, trackId: preferredTrack.id, isActive: true, currentLessonNo: 1 },
          update: { isActive: true },
        });
      }
    }

    // 2) 资料卡 / 圈层 / 难度变更：联动清理失效排期、未读/未评当日内容与未开聊前情卡
    if (hasPersonaPatch || body.speakLevel !== undefined) {
      const todayKey = toDateStringInTz(new Date(), updated.timezone || 'Asia/Shanghai');
      const packDate = new Date(`${todayKey}T00:00:00Z`);

      const [scheduledProactive, readRows, unstartedConvs] = await Promise.all([
        prisma.proactiveMessage.findMany({
          where: { userId, status: 'SCHEDULED' },
          include: { friend: true },
        }),
        prisma.userReading.findMany({ where: { userId }, select: { readingId: true } }),
        prisma.conversation.findMany({
          where: { userId, status: 'ACTIVE', roundCount: 0, friend: { kind: { in: ['FRIEND', 'TEMP'] } } },
          include: { friend: true },
        }),
      ]);

      // 取消不再符合新资料卡门禁或已过时的待发主动来信
      const personaChanged = targetPersonaType !== undefined || targetCircle !== undefined;
      const toCancelIds = scheduledProactive
        .filter((p) => !isFriendAllowedForPersonaOutreach(p.friend, updated) || personaChanged)
        .map((p) => p.id);
      if (toCancelIds.length > 0) {
        await prisma.proactiveMessage.updateMany({
          where: { id: { in: toCancelIds } },
          data: { status: 'CANCELLED', skipReason: 'PERSONA_UPDATED' },
        });
      }

      // 清理今日未评分非卡壳词块与未读阅读，让下次打开即时按新资料组卷
      const readIds = readRows.map((r) => r.readingId);
      await Promise.all([
        prisma.userDailyPackItem.deleteMany({
          where: { userId, date: packDate, rating: null, bucket: { not: 'CHAT_GAP' } },
        }),
        prisma.userDailyReadingItem.deleteMany({
          where: {
            userId,
            date: packDate,
            ...(readIds.length ? { readingId: { notIn: readIds } } : {}),
          },
        }),
      ]);

      // 同步刷新未开始会话的前置设定卡与 ZERO 语速/双语设置
      const personaCtx = toUserPersonaContext(updated);
      const isZero = updated.speakLevel === 'ZERO';
      for (const conv of unstartedConvs) {
        const refreshedBrief = buildSceneBriefForTopic({
          friend: conv.friend,
          user: personaCtx,
        });
        await prisma.conversation.update({
          where: { id: conv.id },
          data: {
            sceneBrief: refreshedBrief as Prisma.InputJsonValue,
            ...(body.speakLevel !== undefined
              ? {
                  speechRate: isZero ? 0.88 : 1.0,
                  shortReplies: isZero,
                  subtitlesExpanded: conv.isFirstSession || isZero,
                }
              : {}),
          },
        }).catch(() => undefined);
      }

      // 若用户切换到 ZERO，已开聊中的好友会话也同步开启双语字幕和慢速
      if (body.speakLevel === 'ZERO') {
        await prisma.conversation.updateMany({
          where: { userId, status: 'ACTIVE', friend: { kind: { in: ['FRIEND', 'TEMP'] } } },
          data: { subtitlesExpanded: true, speechRate: 0.88, shortReplies: true },
        }).catch(() => undefined);
      }
    }

    return { user: updated };
  };

  /** 更新偏好设置（支持 PATCH /api/user/preferences 与 PATCH /api/user/me） */
  app.patch('/api/user/preferences', handleUpdatePreferences);
  app.patch('/api/user/me', handleUpdatePreferences);

  /**
   * 首周冷启动：选择主攻圈层 + 开口自评 + 提前要麦克风权限 + 创建首场带字幕对话与现成短语
   */
  app.post('/api/user/onboarding', async (req) => {
    const body = parseOrThrow(OnboardingBodySchema, req.body ?? {});
    const userId = resolveUserId(req);
    const existing = await requireUser(userId);
    const now = new Date();

    const chosenFriend = body.starterFriendId
      ? await prisma.friend.findUnique({ where: { id: body.starterFriendId } })
      : null;
    const validChosenFriend = chosenFriend?.kind === 'FRIEND' ? chosenFriend : null;
    const starterCircle = validChosenFriend?.circle ?? body.focusCircle;

    const starter = await prisma.circleStarter.findUnique({
      where: { circle: starterCircle },
      include: { chunk: true, friend: true },
    });
    if (!starter) {
      throw new HttpError(500, 'STARTER_MISSING', '未配置该圈层的首聊起手短语');
    }

    let starterFriend = starter.friend;
    let targetChunk = starter.chunk;
    if (validChosenFriend) {
      starterFriend = validChosenFriend;
      const opts = parseStarterOptions(validChosenFriend.starterOptions);
      const preferredOpt = opts.find((o) => o.level === 2 && (o.chunkId || o.chunk)) ?? opts.find((o) => o.chunkId || o.chunk);
      if (preferredOpt?.chunkId) {
        const foundChunk = await prisma.chunk.findUnique({ where: { id: preferredOpt.chunkId } });
        if (foundChunk) targetChunk = foundChunk;
      } else if (preferredOpt?.chunk) {
        const foundChunk = await prisma.chunk.findUnique({ where: { canonicalForm: preferredOpt.chunk } });
        if (foundChunk) targetChunk = foundChunk;
      }
    }

    const fullListUnlockAt = existing.fullListUnlockAt ?? nextDayMidnightCN(now);
    const englishName = body.englishName;
    const cleanBio = body.personaBio?.trim() || undefined;
    const existingBasicProfile = existing.basicProfile;
    const basicProfile = existingBasicProfile && typeof existingBasicProfile === 'object' && !Array.isArray(existingBasicProfile)
      ? existingBasicProfile
      : {};

    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        focusCircle: body.focusCircle,
        ...(body.speakLevel ? { speakLevel: body.speakLevel } : {}),
        personaType: body.personaType,
        englishName,
        ...(['开聊学员', '内测体验账号'].includes(existing.nickname)
          ? {
              nickname: englishName,
              avatarInitial: Array.from(englishName)[0]?.toUpperCase() ?? existing.avatarInitial,
            }
          : {}),
        interests: Array.from(new Set(body.interests)),
        ...(body.customInterest !== undefined
          ? { basicProfile: { ...basicProfile, customInterest: body.customInterest } }
          : {}),
        ...(cleanBio ? { personaBio: cleanBio } : {}),
        personaUpdatedAt: now,
        micPermissionAskedAt:
          body.micPermissionAsked === false ? existing.micPermissionAskedAt : now,
        ...(body.micPermissionGranted !== undefined
          ? { micPermissionGranted: body.micPermissionGranted }
          : {}),
        fullListUnlockAt,
      },
    });

    // 按用户资料卡激活最贴合的默认句型主线（通用职场优先 office，外贸出海优先 trade）
    const allTracks = await prisma.sentenceTrack.findMany({
      orderBy: { sortOrder: 'asc' },
      select: { id: true, title: true, circle: true, sortOrder: true },
    });
    const trackExists = pickPreferredTrackForUser(allTracks, user);
    if (trackExists) {
      await prisma.userTrack.updateMany({ where: { userId }, data: { isActive: false } });
      await prisma.userTrack.upsert({
        where: { userId_trackId: { userId, trackId: trackExists.id } },
        create: { userId, trackId: trackExists.id, isActive: true, currentLessonNo: 1 },
        update: { isActive: true },
      });
    }

    // 若开屏 15 秒实练已完成，严格区分真麦语音开口（晋升掌握 + 48h 复考）与卡片点发（热身 + 12h 复考）
    if (body.sandboxMastered) {
      const isVoiceSandbox = body.sandboxInputMode === 'VOICE';
      await reviewChunk({
        userId,
        chunkId: targetChunk.id,
        rating: isVoiceSandbox ? 'EASY' : 'GOOD',
        source: 'CHAT',
        inputMode: isVoiceSandbox ? 'VOICE' : 'TEXT',
        scaffoldAssisted: !isVoiceSandbox,
        sourceLabel: '开屏 15 秒实练',
      }).catch(() => undefined);
    }

    // 确保新用户置顶 Eva 有一条清晰的欢迎引导
    const [existingEvaConv, evaFriend] = await Promise.all([
      prisma.conversation.findFirst({
        where: { userId, friendId: 'eva', status: 'ACTIVE' },
        select: { id: true },
      }),
      prisma.friend.findUnique({ where: { id: 'eva' }, select: { id: true } }),
    ]);
    if (!existingEvaConv && evaFriend) {
      const welcomePreview = '欢迎加入！点「学习」每天 5 分钟攒活表达，再去对话开口用出来';
      const welcomeFull = `欢迎加入，${englishName}！我已记下你的偏好，后面好友和话题都会贴着你的节奏来。聊完后我会在这里给你 1 句地道对比点评，随时有想改的也可以直接告诉我。`;

      await prisma.conversation.create({
        data: {
          userId,
          friendId: 'eva',
          status: 'ACTIVE',
          unreadCount: 1,
          lastPreview: welcomePreview,
          lastMessageAt: now,
          messages: {
            create: {
              sender: 'EVA',
              type: 'TEXT',
              textEn: welcomeFull,
              speechRate: 1.0,
            },
          },
        },
      }).catch(() => undefined);
    }

    // 创建首场对话（默认带字幕、满 3 轮触发 Eva 点评、注入 1 个现成短语）
    const firstConversation = await getOrCreateConversation(userId, starterFriend.id, {
      isFirstSession: true,
      starterChunkId: targetChunk.id,
    });

    return {
      user,
      starter: {
        ...starter,
        circle: starterCircle,
        friendId: starterFriend.id,
        chunkId: targetChunk.id,
        chunk: targetChunk,
        friend: starterFriend,
      },
      firstConversation,
      fullListUnlockAt,
    };
  });

  /** 重置新手引导与全部学习/记忆状态（方便真机/开发从第 1 页彻底复测） */
  app.post('/api/user/reset-onboarding', async (req) => {
    const userId = resolveUserId(req);
    await requireUser(userId);

    await prisma.$transaction([
      prisma.proactiveMessage.deleteMany({ where: { userId } }),
      prisma.evaReview.deleteMany({ where: { userId } }),
      prisma.messageChunkHit.deleteMany({ where: { userId } }),
      prisma.chunkReviewLog.deleteMany({ where: { userId } }),
      prisma.conversation.deleteMany({ where: { userId } }),
      prisma.userFriendState.deleteMany({ where: { userId } }),
      prisma.userDailyPackItem.deleteMany({ where: { userId } }),
      prisma.userDailyReadingItem.deleteMany({ where: { userId } }),
      prisma.userDailyWord.deleteMany({ where: { userId } }),
      prisma.userReading.deleteMany({ where: { userId } }),
      prisma.userChunk.deleteMany({ where: { userId } }),
      prisma.userTrack.deleteMany({ where: { userId } }),
      prisma.user.update({
        where: { id: userId },
        data: {
          nickname: userId === 'demo_user' ? '内测体验账号' : '开聊学员',
          avatarInitial: '我',
          speakLevel: null,
          englishName: null,
          personaType: null,
          interests: [],
          personaBio: null,
          basicProfile: Prisma.DbNull,
          globalMemory: null,
          personaUpdatedAt: null,
          evaPersonaAskedAt: null,
          streakDays: 0,
          lastSpokeDate: null,
          firstSessionDoneAt: null,
          fullListUnlockAt: null,
          micPermissionAskedAt: null,
          micPermissionGranted: null,
        },
      }),
    ]);

    return { ok: true };
  });

  /** 首页「对话」消息列表聚合接口（含置顶 Eva、四个学习入口、好友会话和完整好友列表解锁状态） */
  app.get('/api/home', async (req) => {
    const userId = resolveUserId(req);
    const user = await requireUser(userId);
    const now = new Date();

    const [stats, conversations, evaFriend, starter, pendingNotifications] = await Promise.all([
      getNotebookStats(userId),
      prisma.conversation.findMany({
        where: { userId, status: 'ACTIVE' },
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
              voicePreset: true,
              city: true,
              interactionMode: true,
              defaultSceneBrief: true,
            },
          },
        },
      }),
      prisma.friend.findUnique({
        where: { id: 'eva' },
        select: { id: true, name: true, initial: true, roleLabel: true, openerEn: true },
      }),
      prisma.circleStarter.findUnique({
        where: { circle: user.focusCircle },
        include: {
          chunk: { select: { id: true, canonicalForm: true, zh: true, ipa: true } },
          friend: { select: { id: true, name: true, roleLabel: true } },
        },
      }),
      prisma.proactiveMessage.findMany({
        where: { userId, status: 'SCHEDULED' },
        orderBy: { scheduledAt: 'asc' },
        include: {
          friend: {
            select: { id: true, name: true, initial: true, roleLabel: true, accent: true },
          },
        },
        take: 5,
      }),
    ]);

    const isFullListUnlocked = computeIsFullListUnlocked(user, now);
    const learningAvailable = Boolean(user.speakLevel || user.fullListUnlockAt || user.firstSessionDoneAt);
    const evaConv = conversations.find((c) => c.friend.kind === 'TEACHER') ?? null;
    const friendConvs = conversations.filter((c) => c.friend.kind !== 'TEACHER');

    return {
      user: {
        id: user.id,
        nickname: user.nickname,
        focusCircle: user.focusCircle,
        theme: user.theme,
        isFullListUnlocked,
        firstSessionDone: Boolean(user.firstSessionDoneAt),
      },
      pinnedEva: {
        friend: evaFriend,
        unreadCount: evaConv?.unreadCount ?? 0,
        lastPreview: evaConv?.lastPreview ?? evaFriend?.openerEn ?? '',
        lastMessageAt: evaConv?.lastMessageAt ?? null,
      },
      modules: [
        { key: 'daily_words', title: '每日单词', badge: '词块', unlocked: learningAvailable },
        { key: 'daily_sentences', title: '每日句型', badge: '精学', unlocked: learningAvailable },
        { key: 'daily_readings', title: '每日阅读', badge: '听读', unlocked: learningAvailable },
        {
          key: 'vocabulary_notes',
          title: '生词笔记',
          badge: '笔记',
          unlocked: learningAvailable,
          masteredTotal: stats.masteredTotal,
          reserveTotal: stats.reserveTotal,
        },
      ],
      conversations: friendConvs,
      starter,
      pendingNotifications,
    };
  });
}
