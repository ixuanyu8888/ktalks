import type { Chunk, Friend, Prisma, User } from '@prisma/client';
import { prisma } from '../db.js';
import {
  getLocalMinutesInTz,
  parseHHMM,
  parseStarterOptions,
  startOfDayInTz,
  truncateChars,
} from '../lib/http.js';
import { generateProactiveOutreach, type ProactiveOutreachTrigger } from './ai/doubao.js';
import { computeRetrievability, syncDecayingChunks } from './fsrs.js';
import {
  buildSceneBriefForTopic,
  isChunkRelevantForPersona,
  isForeignTradeOnlyChunk,
  isFriendAllowedForPersonaOutreach,
  scoreFriendForUser,
  scoreTextByInterests,
  toUserPersonaContext,
} from './persona.js';

const MS_PER_HOUR = 3600 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

export type OutreachChannel = 'IN_APP' | 'PUSH';
export type OutreachTrigger =
  | 'CHAT_MOMENTUM'
  | 'STUDY_WARM'
  | 'DIRECTOR_REVIEW'
  | 'APP_OPEN'
  | 'HOME_PULSE';

export const CITY_TIMEZONES: Record<string, string> = {
  洛杉矶: 'America/Los_Angeles',
  旧金山: 'America/Los_Angeles',
  西雅图: 'America/Los_Angeles',
  圣地亚哥: 'America/Los_Angeles',
  波特兰: 'America/Los_Angeles',
  拉斯维加斯: 'America/Los_Angeles',
  丹佛: 'America/Denver',
  芝加哥: 'America/Chicago',
  休斯顿: 'America/Chicago',
  奥斯汀: 'America/Chicago',
  纽约: 'America/New_York',
  波士顿: 'America/New_York',
  迈阿密: 'America/New_York',
  伦敦: 'Europe/London',
  曼彻斯特: 'Europe/London',
  爱丁堡: 'Europe/London',
  牛津: 'Europe/London',
  拉各斯: 'Africa/Lagos',
  迪拜: 'Asia/Dubai',
  香港: 'Asia/Hong_Kong',
};

export function getFriendLocalHour(city?: string | null, now = new Date()): number | null {
  if (!city) return null;
  const tz = CITY_TIMEZONES[city];
  if (!tz) return null;
  return Math.floor(getLocalMinutesInTz(now, tz) / 60);
}

export function formatFriendLocalTime(city?: string | null, now = new Date()): string | null {
  if (!city) return null;
  const tz = CITY_TIMEZONES[city];
  if (!tz) return null;
  const mins = getLocalMinutesInTz(now, tz);
  const hh = String(Math.floor(mins / 60)).padStart(2, '0');
  const mm = String(mins % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export type SelectedTarget = {
  chunk: Chunk;
  priority: number;
  highlightInHint: boolean;
};

/**
 * 导演引擎核心选词（PRD 6.3）：
 * Priority(c) = w1*(1 - R_c) + w2*I(黄金窗口 2h~18h) + w3*I(scaffold_assisted_c) - w4*RecentAttempts_c
 * 每次对话严格只注入 Top 1~2 个隐藏考纲。
 */
export async function selectHiddenTargets(
  userId: string,
  friend: Friend,
  options: {
    isFirstSession?: boolean;
    starterChunkId?: string | null;
    limit?: number;
  } = {},
): Promise<SelectedTarget[]> {
  const now = new Date();
  const limit = Math.min(2, Math.max(1, options.limit ?? 2));
  await syncDecayingChunks(userId, now);

  const [user, userChunks] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { personaType: true, focusCircle: true, interests: true },
    }),
    prisma.userChunk.findMany({
      where: {
        userId,
        memoryState: { in: ['RESERVE', 'DECAYING', 'MASTERED'] },
      },
      include: { chunk: true },
    }),
  ]);

  const friendDomains = new Set(friend.domainTags);
  const scored: SelectedTarget[] = userChunks
    .filter((uc) => {
      if (options.starterChunkId && uc.chunkId === options.starterChunkId) return true;
      // 避免把强外贸专有词块硬塞进日常闲聊或非外贸用户会话
      if (friend.interactionMode === 'CASUAL' && isForeignTradeOnlyChunk(uc.chunk)) return false;
      if (user && !isChunkRelevantForPersona(uc.chunk, user)) return false;
      return true;
    })
    .map((uc) => {
      const baseAt = uc.lastReviewedAt ?? uc.reservedAt ?? uc.firstSeenAt ?? uc.createdAt;
      const elapsedHours = Math.max(0, (now.getTime() - baseAt.getTime()) / MS_PER_HOUR);
      const elapsedDays = elapsedHours / 24;
      const r =
        uc.stabilityS > 0 ? computeRetrievability(uc.stabilityS, elapsedDays) : uc.retrievabilityR;

      const inGoldenWindow = elapsedHours >= 2 && elapsedHours <= 18 ? 1 : 0;
      const warmupFlag = uc.scaffoldAssisted || (uc.lastInputMode === 'TEXT' && !uc.voiceMasteredAt) ? 1 : 0;
      const decayingBonus = uc.memoryState === 'DECAYING' ? 0.35 : 0;
      const circleMatch = uc.chunk.circle && friend.circle && uc.chunk.circle === friend.circle ? 0.18 : 0;
      const domainOverlap = uc.chunk.domainTags.some((t) => friendDomains.has(t)) ? 0.25 : 0;
      const interestBonus = user?.interests?.length
        ? Math.min(0.3, scoreTextByInterests(`${uc.chunk.canonicalForm} ${uc.chunk.zh}`, uc.chunk.domainTags, user.interests) * 0.2)
        : 0;

      const priority =
        0.45 * (1 - r) +
        0.3 * inGoldenWindow +
        0.25 * warmupFlag -
        0.15 * uc.recentAttempts +
        decayingBonus +
        circleMatch +
        domainOverlap +
        interestBonus;

      return {
        chunk: uc.chunk,
        priority: Number(priority.toFixed(4)),
        highlightInHint: uc.fadingStage === 0,
      };
    });

  scored.sort((a, b) => b.priority - a.priority);

  const selected: SelectedTarget[] = [];
  const usedIds = new Set<string>();

  // 主动带词开聊和首聊都将指定的词块放在首位。
  if (options.starterChunkId) {
    const starterInPool = scored.find((s) => s.chunk.id === options.starterChunkId);
    if (starterInPool) {
      selected.push({ ...starterInPool, priority: 99, highlightInHint: true });
      usedIds.add(starterInPool.chunk.id);
    } else {
      const starterChunk = await prisma.chunk.findUnique({ where: { id: options.starterChunkId } });
      if (starterChunk) {
        selected.push({ chunk: starterChunk, priority: 99, highlightInHint: true });
        usedIds.add(starterChunk.id);
      }
    }
  }

  for (const item of scored) {
    if (selected.length >= limit) break;
    if (usedIds.has(item.chunk.id)) continue;
    selected.push(item);
    usedIds.add(item.chunk.id);
  }

  // 若用户笔记尚空，回退使用好友自带 starterOptions 关联的短语
  if (selected.length < limit) {
    const starterOpts = parseStarterOptions(friend.starterOptions);
    const candidateIds = starterOpts
      .map((o) => o.chunkId)
      .filter((id): id is string => Boolean(id && !usedIds.has(id)));
    if (candidateIds.length > 0) {
      const extraChunks = await prisma.chunk.findMany({ where: { id: { in: candidateIds } } });
      for (const c of extraChunks) {
        if (selected.length >= limit) break;
        const uc = userChunks.find((item) => item.chunkId === c.id);
        selected.push({
          chunk: c,
          priority: 0.5,
          highlightInHint: (uc?.fadingStage ?? 0) === 0,
        });
        usedIds.add(c.id);
      }
    }
  }

  return selected;
}

/** 判断指定时刻是否在用户的夜间免打扰窗口内（如 22:30 - 07:30） */
export function isWithinDndWindow(date: Date, user: Pick<User, 'dndEnabled' | 'dndStart' | 'dndEnd' | 'timezone'>): boolean {
  if (!user.dndEnabled) return false;
  const localMins = getLocalMinutesInTz(date, user.timezone || 'Asia/Shanghai');
  const startMins = parseHHMM(user.dndStart || '22:30');
  const endMins = parseHHMM(user.dndEnd || '07:30');
  if (startMins === endMins) return false;
  if (startMins > endMins) {
    return localMins >= startMins || localMins < endMins;
  }
  return localMins >= startMins && localMins < endMins;
}

/** 将目标时间平滑顺延出夜间免打扰窗口 */
export function shiftOutOfDnd(
  target: Date,
  user: Pick<User, 'dndEnabled' | 'dndStart' | 'dndEnd' | 'timezone'>,
): Date {
  if (!isWithinDndWindow(target, user)) {
    return target;
  }
  const endMins = parseHHMM(user.dndEnd || '07:30');
  const localMins = getLocalMinutesInTz(target, user.timezone || 'Asia/Shanghai');
  const shiftMins =
    localMins <= endMins ? endMins - localMins : 24 * 60 - localMins + endMins;
  return new Date(target.getTime() + shiftMins * 60 * 1000);
}

/** 计算次日（或 16~24h 后）自然跟进发送点（避开夜间免打扰） */
export function computeNextDayFollowupTime(
  now: Date,
  user: Pick<User, 'dndEnabled' | 'dndStart' | 'dndEnd' | 'timezone'>,
  hoursAhead = 24,
): Date {
  const target = new Date(now.getTime() + hoursAhead * MS_PER_HOUR);
  return shiftOutOfDnd(target, user);
}

/**
 * 导演引擎双轨防骚扰检查：
 * - 公共红线：未读好友会话 ≥ 2 条暂停；48h~72h 内未回复过该好友上次主动来信则静默冷却
 * - PUSH（锁屏通知）：严守夜间免打扰（22:30-07:30）、同好友 24h 冷却、每日上限 2 次
 * - IN_APP（站内活跃）：不拦夜间且不受每日 2 次锁屏上限限制，同好友冷却缩至 4h
 */
export async function checkAntiHarassment(
  userId: string,
  friendId: string,
  now = new Date(),
  options: { channel?: OutreachChannel; capReferenceNow?: Date } = {},
): Promise<{ allowed: boolean; reason?: string }> {
  const channel = options.channel ?? 'PUSH';
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { allowed: false, reason: 'USER_NOT_FOUND' };

  const unreadFriendConversations = await prisma.conversation.count({
    where: {
      userId,
      status: 'ACTIVE',
      unreadCount: { gt: 0 },
      friend: { kind: { in: ['FRIEND', 'TEMP'] } },
    },
  });
  if (unreadFriendConversations >= 2) {
    return { allowed: false, reason: '当前未读好友消息已达 2 条，暂停推送防打扰' };
  }

  const friendState = await prisma.userFriendState.findUnique({
    where: { userId_friendId: { userId, friendId } },
  });

  // 沉默冷处理：上次主动来信后用户一直没回，72 小时内绝不连环追问
  if (
    friendState?.lastOutreachAt &&
    (!friendState.lastUserReplyAt || friendState.lastOutreachAt > friendState.lastUserReplyAt) &&
    now.getTime() - friendState.lastOutreachAt.getTime() < 72 * MS_PER_HOUR
  ) {
    return { allowed: false, reason: '该好友上次来信尚未回复，静默冷却中' };
  }

  if (channel === 'IN_APP') {
    if (
      friendState?.lastOutreachAt &&
      now.getTime() - friendState.lastOutreachAt.getTime() < 4 * MS_PER_HOUR
    ) {
      return { allowed: false, reason: '该好友 4 小时内刚发起过互动' };
    }
    return { allowed: true };
  }

  if (isWithinDndWindow(now, user)) {
    return { allowed: false, reason: '夜间免打扰时段（22:30-07:30）暂不推送' };
  }

  if (
    friendState?.lastOutreachAt &&
    now.getTime() - friendState.lastOutreachAt.getTime() < MS_PER_DAY
  ) {
    return { allowed: false, reason: '该好友 24 小时内已主动来信过' };
  }

  const capRef = options.capReferenceNow ?? now;
  const dayStart = startOfDayInTz(capRef, user.timezone || 'Asia/Shanghai');
  const todayPushDelivered = await prisma.proactiveMessage.count({
    where: {
      userId,
      status: 'DELIVERED',
      deliveredAt: { gte: dayStart },
      localNotificationId: { not: null },
    },
  });
  if (todayPushDelivered >= 2) {
    return { allowed: false, reason: '今日锁屏主动来信已达上限（2 次）' };
  }

  return { allowed: true };
}

function mapTriggerToPromptTrigger(trigger: OutreachTrigger, isTemp: boolean): ProactiveOutreachTrigger {
  if (isTemp) return 'TEMP_EVENT';
  if (trigger === 'HOME_PULSE') return 'APP_OPEN';
  return trigger;
}

/**
 * 热情驱动动态扩圈与导演引擎选人（支持 IN_APP 站内即时触达 & PUSH 后台锁屏排期）
 */
export async function evaluateEngagementOutreach(
  userId: string,
  options: {
    channel: OutreachChannel;
    trigger: OutreachTrigger;
    excludeFriendId?: string;
    referrerFriendId?: string;
    focusChunkId?: string;
    scheduleAheadHours?: number;
    now?: Date;
  },
) {
  const now = options.now ?? new Date();
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { scheduled: false as const, reason: '用户不存在' };

  const scheduledAt = options.scheduleAheadHours
    ? shiftOutOfDnd(new Date(now.getTime() + options.scheduleAheadHours * MS_PER_HOUR), user)
    : now;

  if (options.channel === 'IN_APP' && !user.firstSessionDoneAt && (options.trigger === 'HOME_PULSE' || options.trigger === 'APP_OPEN')) {
    const repliedConvCount = await prisma.conversation.count({
      where: {
        userId,
        friend: { kind: 'FRIEND' },
        roundCount: { gt: 0 },
      },
    });
    if (repliedConvCount === 0) {
      return { scheduled: false as const, reason: '等待完成首聊第 1 轮后再引入其他好友' };
    }
  }

  // 全局未读红线：已有 ≥2 位好友未读，暂停引入新人或新来信
  const unreadFriendConversations = await prisma.conversation.count({
    where: {
      userId,
      status: 'ACTIVE',
      unreadCount: { gt: 0 },
      friend: { kind: { in: ['FRIEND', 'TEMP'] } },
    },
  });
  if (unreadFriendConversations >= 2) {
    return { scheduled: false as const, reason: '当前未读好友消息已达 2 条，暂停推送防打扰' };
  }

  if (options.channel === 'PUSH') {
    if (isWithinDndWindow(scheduledAt, user)) {
      return { scheduled: false as const, reason: '夜间免打扰时段（22:30-07:30）暂不推送' };
    }
    const dayStart = startOfDayInTz(now, user.timezone || 'Asia/Shanghai');
    const todayPushDelivered = await prisma.proactiveMessage.count({
      where: {
        userId,
        status: 'DELIVERED',
        deliveredAt: { gte: dayStart },
        localNotificationId: { not: null },
      },
    });
    if (todayPushDelivered >= 2) {
      return { scheduled: false as const, reason: '今日锁屏主动来信已达上限（2 次）' };
    }
  } else {
    // IN_APP 站内频率节流：不设破冰门槛，不同好友来信本身即可帮助破冰
    const lastDelivered = await prisma.proactiveMessage.findFirst({
      where: { userId, status: 'DELIVERED', deliveredAt: { not: null } },
      orderBy: { deliveredAt: 'desc' },
      select: { deliveredAt: true },
    });
    if (lastDelivered?.deliveredAt) {
      const minGapSec =
        options.trigger === 'CHAT_MOMENTUM' || options.trigger === 'STUDY_WARM' ? 45 : 120;
      const elapsedSec = (now.getTime() - lastDelivered.deliveredAt.getTime()) / 1000;
      if (elapsedSec < minGapSec) {
        return { scheduled: false as const, reason: '刚刚已经有好友发来消息，先留出对话节奏' };
      }
    }
  }

  await syncDecayingChunks(userId, now);

  const warmupSince = new Date(now.getTime() - 48 * MS_PER_HOUR);
  const [priorityCandidates, candidates, conversations, friendStates, allContacts] = await Promise.all([
    prisma.userChunk.findMany({
      where: {
        userId,
        OR: [
          { memoryState: 'DECAYING' },
          {
            voiceMasteredAt: null,
            lastReviewedAt: { gte: warmupSince },
            OR: [{ lastInputMode: 'TEXT' }, { scaffoldAssisted: true }],
          },
        ],
      },
      include: { chunk: true },
      orderBy: [{ lastReviewedAt: { sort: 'desc', nulls: 'last' } }, { nextReviewAt: 'asc' }],
      take: 10,
    }),
    prisma.userChunk.findMany({
      where: { userId, memoryState: { in: ['DECAYING', 'RESERVE'] } },
      include: { chunk: true },
      orderBy: [{ memoryState: 'asc' }, { nextReviewAt: 'asc' }],
      take: 10,
    }),
    prisma.conversation.findMany({
      where: { userId, friend: { kind: { in: ['FRIEND', 'TEMP'] } } },
      include: { friend: { select: { id: true, kind: true, circle: true } } },
    }),
    prisma.userFriendState.findMany({ where: { userId } }),
    prisma.friend.findMany({
      where: { isActive: true, kind: { in: ['FRIEND', 'TEMP'] } },
      orderBy: { sortOrder: 'asc' },
    }),
  ]);

  const engagedFriendIds = new Set(conversations.map((c) => c.friendId));
  const activeFriendConvs = conversations.filter((c) => c.status === 'ACTIVE' && c.friend.kind === 'FRIEND');
  const activeFriendCount = activeFriendConvs.length;
  const activeMainCircleCount = activeFriendConvs.filter((c) => c.friend.circle === user.focusCircle).length;
  const activeOtherCircleCount = activeFriendCount - activeMainCircleCount;
  const hasActiveTemp = conversations.some((c) => c.status === 'ACTIVE' && c.friend.kind === 'TEMP');
  const stateMap = new Map(friendStates.map((s) => [s.friendId, s]));

  const priorityChunk = (priorityCandidates.find((entry) => entry.chunkId === options.focusChunkId) ??
    priorityCandidates[0])?.chunk;
  const focusChunk = !priorityChunk && options.focusChunkId
    ? candidates.find((entry) => entry.chunkId === options.focusChunkId)?.chunk ??
      await prisma.chunk.findUnique({ where: { id: options.focusChunkId } })
    : null;
  const targetChunk = priorityChunk ?? focusChunk ?? candidates[0]?.chunk ?? null;
  const targetDomains = new Set(targetChunk?.domainTags ?? []);
  let recentTargetFriend: { id: string; circle: Friend['circle'] } | undefined;
  if (targetChunk) {
    const recentSince = new Date(now.getTime() - 7 * MS_PER_DAY);
    const [miss, warmup] = await Promise.all([
      prisma.conversationTarget.findFirst({
        where: {
          chunkId: targetChunk.id,
          hit: false,
          conversation: { userId, roundCount: { gt: 0 }, lastMessageAt: { gte: recentSince } },
        },
        orderBy: { conversation: { lastMessageAt: 'desc' } },
        select: { conversation: { select: { lastMessageAt: true, friend: { select: { id: true, circle: true } } } } },
      }),
      prisma.messageChunkHit.findFirst({
        where: {
          userId, chunkId: targetChunk.id, createdAt: { gte: recentSince },
          OR: [{ inputMode: 'TEXT' }, { scaffoldAssisted: true }],
        },
        orderBy: { createdAt: 'desc' },
        select: {
          createdAt: true,
          message: { select: { conversation: { select: { friend: { select: { id: true, circle: true } } } } } },
        },
      }),
    ]);
    recentTargetFriend = warmup && (!miss?.conversation.lastMessageAt || warmup.createdAt >= miss.conversation.lastMessageAt)
      ? warmup.message.conversation.friend
      : miss?.conversation.friend;
  }

  const allowedContacts = allContacts.filter((f) => isFriendAllowedForPersonaOutreach(f, user));
  const poolContacts = allowedContacts.length > 0
    ? allowedContacts
    : allContacts.filter((f) => f.kind === 'FRIEND' && f.interactionMode === 'CASUAL');

  const fixedFriends = poolContacts.filter((f) => f.kind === 'FRIEND');
  const tempFriends = poolContacts.filter((f) => f.kind === 'TEMP');

  const isExcluded = (friendId: string) =>
    friendId === options.excludeFriendId || friendId === recentTargetFriend?.id;
  const uncontactedFixed = fixedFriends.filter(
    (f) => !engagedFriendIds.has(f.id) && !isExcluded(f.id),
  );
  const existingFixed = fixedFriends.filter(
    (f) => engagedFriendIds.has(f.id) && !isExcluded(f.id),
  );
  const uncontactedTemp = tempFriends.filter(
    (f) => !engagedFriendIds.has(f.id) && !isExcluded(f.id),
  );

  const preferredCircle = recentTargetFriend?.circle;

  const scoreFriend = (f: Friend, isNew: boolean): number => {
    let score = scoreFriendForUser(f, user) * 0.25;
    if (f.circle === user.focusCircle) {
      score += 0.35;
    } else if (activeMainCircleCount >= 2 && activeOtherCircleCount === 0 && f.interactionMode === 'CASUAL') {
      // 聊开 2 位主圈层好友后，自然穿插 1 位日常好友调剂
      score += 0.45;
    } else if (activeMainCircleCount >= 4 && activeOtherCircleCount < 2) {
      score += 0.25;
    }

    if (preferredCircle && f.circle === preferredCircle) score += 0.32;
    if (targetChunk?.circle && f.circle === targetChunk.circle) score += 0.2;
    if (f.domainTags.some((t) => targetDomains.has(t))) score += 0.35;

    const localHour = getFriendLocalHour(f.city, scheduledAt);
    if (localHour !== null && localHour >= 8 && localHour <= 22) {
      score += 0.15;
    }

    if (!isNew) {
      // 优先熟人续聊，减少陌生突袭感
      score += 0.28;
      const st = stateMap.get(f.id);
      if (st?.lastUserReplyAt) {
        const hoursSinceReply = (now.getTime() - st.lastUserReplyAt.getTime()) / MS_PER_HOUR;
        if (hoursSinceReply >= 4) score += 0.2;
      }
    }
    return score + Math.random() * 0.12;
  };

  const rankedCandidates: Friend[] = [];

  // 1) 临时联系人仅在允许该圈层（外贸/出国）且聊开 ≥3 位好友后偶发出现，避免突袭日常用户
  if (
    !hasActiveTemp &&
    activeFriendCount >= 3 &&
    uncontactedTemp.length > 0 &&
    (activeFriendCount % 4 === 0 || Math.random() < 0.18)
  ) {
    const circleTemp = uncontactedTemp.find((t) => t.circle === user.focusCircle) ?? uncontactedTemp[0];
    if (circleTemp) rankedCandidates.push(circleTemp);
  }

  // 2) 优先熟人续聊，适度引入新好友（不盲目轰炸陌生人）
  const sortedNew = [...uncontactedFixed].sort((a, b) => scoreFriend(b, true) - scoreFriend(a, true));
  const sortedExisting = [...existingFixed].sort((a, b) => scoreFriend(b, false) - scoreFriend(a, false));

  if (activeFriendCount <= 1) {
    const mainCircleNew = sortedNew.filter((f) => f.circle === user.focusCircle || f.interactionMode === 'CASUAL');
    const otherNew = sortedNew.filter((f) => !mainCircleNew.includes(f));
    rankedCandidates.push(...mainCircleNew, ...otherNew, ...sortedExisting);
  } else {
    const preferNew = sortedNew.length > 0 && (activeFriendCount < 4 ? Math.random() < 0.45 : Math.random() < 0.28);
    if (preferNew) {
      rankedCandidates.push(...sortedNew, ...sortedExisting);
    } else {
      rankedCandidates.push(...sortedExisting, ...sortedNew);
    }
  }

  const referrerFriend = options.referrerFriendId
    ? allContacts.find((f) => f.id === options.referrerFriendId)
    : undefined;

  const userPersona = toUserPersonaContext(user);

  for (const friend of rankedCandidates) {
    const check = await checkAntiHarassment(userId, friend.id, scheduledAt, {
      channel: options.channel,
      capReferenceNow: now,
    });
    if (!check.allowed) continue;

    const isNewFriend = !engagedFriendIds.has(friend.id);
    const matchedTarget = targetChunk;

    const localTimeLabel = formatFriendLocalTime(friend.city, scheduledAt);
    const friendState = stateMap.get(friend.id);

    const crossFriend = friend.circle ? allContacts
      .filter((contact) => contact.id !== friend.id && contact.circle === friend.circle)
      .map((contact) => ({
        name: contact.name,
        memory: stateMap.get(contact.id)?.memorySummary?.split('；')[0]?.trim() ?? '',
        lastReplyAt: stateMap.get(contact.id)?.lastUserReplyAt?.getTime() ?? 0,
      }))
      .filter((contact) => contact.memory)
      .sort((a, b) => b.lastReplyAt - a.lastReplyAt)[0] : undefined;

    const sceneBrief = buildSceneBriefForTopic({
      friend,
      user: userPersona,
      followupSummary: !isNewFriend ? friendState?.memorySummary?.split('；')[0]?.trim() ?? null : null,
      referrerName: isNewFriend ? referrerFriend?.name ?? null : null,
      targetChunkZh: matchedTarget?.zh ?? null,
    });

    const outreach = await generateProactiveOutreach({
      friend,
      trigger: mapTriggerToPromptTrigger(options.trigger, friend.kind === 'TEMP'),
      isNewFriend,
      referrerFriendName: isNewFriend ? referrerFriend?.name ?? null : null,
      recentTopicSummary: friendState?.memorySummary ?? null,
      targetChunk: matchedTarget
        ? { canonicalForm: matchedTarget.canonicalForm, zh: matchedTarget.zh }
        : null,
      localTimeLabel,
      crossFriend,
      userPersona,
      sceneBrief,
    });

    const enrichedSceneBrief = {
      ...sceneBrief,
      ...(outreach.topicFocusZh ? { topicFocus: outreach.topicFocusZh } : {}),
      ...(outreach.talkAnglesZh?.length ? { talkAngles: outreach.talkAnglesZh } : {}),
    };

    const kind = friend.kind === 'TEMP' ? 'TEMP_INQUIRY' : 'DIRECTOR_OUTREACH';
    const localNotificationId =
      options.channel === 'PUSH'
        ? `ktalk-push-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        : null;

    const summaryText = isNewFriend
      ? `${friend.interactionMode === 'SCENARIO' ? '情景演练' : '日常开聊'} · ${friend.name}`
      : matchedTarget
        ? `复现词块「${matchedTarget.zh}」`
        : `${friend.name} 续聊跟进`;

    const proactive = await prisma.proactiveMessage.create({
      data: {
        userId,
        friendId: friend.id,
        kind,
        status: 'SCHEDULED',
        basedOnSummary: truncateChars(summaryText, 40),
        localNotificationId,
        messageEn: outreach.en,
        messageZh: outreach.zh,
        sceneBrief: enrichedSceneBrief as Prisma.InputJsonValue,
        targetChunkIds: matchedTarget ? [matchedTarget.id] : [],
        scheduledAt,
      },
      include: {
        friend: {
          select: { id: true, name: true, initial: true, roleLabel: true, accent: true, kind: true, city: true },
        },
      },
    });

    return { scheduled: true as const, proactive, isNewFriend };
  }

  return { scheduled: false as const, reason: '暂未找到满足防骚扰红线的好友（免打扰/冷却中/未读已满）' };
}

/** 评估并生成 1 条符合锁屏推送规范的导演引擎主动设局消息（兼容旧调用方） */
export async function evaluateDirectorOutreach(userId: string, now = new Date()) {
  return evaluateEngagementOutreach(userId, {
    channel: 'PUSH',
    trigger: 'DIRECTOR_REVIEW',
    now,
  });
}
