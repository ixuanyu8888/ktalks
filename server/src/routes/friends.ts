import type { FastifyInstance } from 'fastify';
import type { Accent, FocusCircle, FriendKind } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireUser, resolveUserId } from '../lib/auth.js';
import { HttpError, parseOrThrow, parseStarterOptions } from '../lib/http.js';
import { getCachedSpeechUrl } from '../services/ai/volcSpeech.js';
import { scoreFriendForUser } from '../services/persona.js';

const FriendsQuerySchema = z.object({
  circle: z.enum(['TRADE', 'LIFE', 'SOCIAL']).optional(),
  accent: z.enum(['US', 'UK']).optional(),
  includeTeacher: z.enum(['true', 'false']).optional(),
  includeTemp: z.enum(['true', 'false']).optional(),
});

export async function friendRoutes(app: FastifyInstance) {
  /** 获取 30 位好友列表（支持 circle / accent / includeTeacher / includeTemp 筛选） */
  app.get('/api/friends', async (req) => {
    const query = parseOrThrow(FriendsQuerySchema, req.query ?? {});
    const userId = resolveUserId(req);

    const includeTeacher = query.includeTeacher !== 'false' && !query.circle;
    const includeTemp = query.includeTemp === 'true';

    const kinds: FriendKind[] = ['FRIEND'];
    if (includeTeacher) kinds.push('TEACHER');
    if (includeTemp) kinds.push('TEMP');

    const where: {
      isActive: boolean;
      kind: { in: FriendKind[] };
      circle?: FocusCircle;
      accent?: Accent;
    } = {
      isActive: true,
      kind: { in: kinds },
    };
    if (query.circle) where.circle = query.circle;
    if (query.accent) where.accent = query.accent;

    const [user, friends, starters, userStates] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId } }),
      prisma.friend.findMany({
        where,
        orderBy: { sortOrder: 'asc' },
        select: {
          id: true,
          kind: true,
          name: true,
          initial: true,
          roleLabel: true,
          circle: true,
          accent: true,
          gender: true,
          personality: true,
          topics: true,
          domainTags: true,
          city: true,
          bio: true,
          voicePreset: true,
          openerEn: true,
          openerZh: true,
          openerSec: true,
          interactionMode: true,
          defaultSceneBrief: true,
          starterOptions: true,
        },
      }),
      prisma.circleStarter.findMany({
        include: {
          chunk: true,
          friend: {
            select: { id: true, name: true, initial: true, roleLabel: true, accent: true },
          },
        },
      }),
      prisma.userFriendState.findMany({
        where: { userId },
        select: { friendId: true, lastOutreachAt: true, lastUserReplyAt: true, memorySummary: true },
      }),
    ]);

    const stateMap = new Map(userStates.map((s) => [s.friendId, s]));
    const enriched = await Promise.all(
      friends.map(async (f) => ({
        ...f,
        starterOptions: parseStarterOptions(f.starterOptions),
        openerAudioUrl:
          f.kind === 'TEACHER'
            ? null
            : await getCachedSpeechUrl({
                text: f.openerEn,
                friendId: f.id,
                voicePreset: f.voicePreset,
                accent: f.accent,
                gender: f.gender,
              }),
        relation: stateMap.get(f.id) ?? null,
      })),
    );

    const starterChunkIds = new Set<string>();
    const starterChunkForms = new Set<string>();
    for (const f of enriched) {
      for (const opt of f.starterOptions) {
        if (opt.chunkId) starterChunkIds.add(opt.chunkId);
        else if (opt.chunk) starterChunkForms.add(opt.chunk);
      }
    }
    const starterChunks =
      starterChunkIds.size || starterChunkForms.size
        ? await prisma.chunk.findMany({
            where: {
              OR: [
                ...(starterChunkIds.size ? [{ id: { in: [...starterChunkIds] } }] : []),
                ...(starterChunkForms.size ? [{ canonicalForm: { in: [...starterChunkForms] } }] : []),
              ],
            },
          })
        : [];

    const fixedFriends = enriched.filter((f) => f.kind === 'FRIEND');
    const teacher = enriched.find((f) => f.kind === 'TEACHER') ?? null;
    const recommendedIds = user
      ? [...fixedFriends]
          .map((f) => ({ id: f.id, score: scoreFriendForUser(f, user) }))
          .filter((item) => item.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 6)
          .map((item) => item.id)
      : [];

    return {
      friends: enriched,
      teacher,
      recommendedIds,
      groups: {
        TRADE: fixedFriends.filter((f) => f.circle === 'TRADE'),
        LIFE: fixedFriends.filter((f) => f.circle === 'LIFE'),
        SOCIAL: fixedFriends.filter((f) => f.circle === 'SOCIAL'),
      },
      starters,
      starterChunks,
      total: fixedFriends.length,
    };
  });

  /** 获取 3 个圈层首聊现成短语与对应首聊好友（首周规则 4） */
  app.get('/api/friends/starters', async () => {
    const starters = await prisma.circleStarter.findMany({
      include: {
        chunk: true,
        friend: {
          select: {
            id: true,
            name: true,
            initial: true,
            roleLabel: true,
            circle: true,
            accent: true,
            openerEn: true,
            openerZh: true,
            openerSec: true,
          },
        },
      },
    });
    return { starters };
  });

  /** 获取单个好友完整人设、开场语及当前会话摘要 */
  app.get('/api/friends/:id', async (req) => {
    const { id } = parseOrThrow(z.object({ id: z.string().min(1) }), req.params);
    const userId = resolveUserId(req);
    await requireUser(userId);

    const [friend, relation, activeConv] = await Promise.all([
      prisma.friend.findUnique({ where: { id } }),
      prisma.userFriendState.findUnique({
        where: { userId_friendId: { userId, friendId: id } },
      }),
      prisma.conversation.findFirst({
        where: { userId, friendId: id, status: 'ACTIVE' },
        orderBy: { updatedAt: 'desc' },
        select: { id: true, roundCount: true, unreadCount: true, lastMessageAt: true },
      }),
    ]);

    if (!friend) {
      throw new HttpError(404, 'FRIEND_NOT_FOUND', `未找到好友 ${id}`);
    }

    const openerAudioUrl =
      friend.kind === 'TEACHER'
        ? null
        : await getCachedSpeechUrl({
            text: friend.openerEn,
            friendId: friend.id,
            voicePreset: friend.voicePreset,
            accent: friend.accent,
            gender: friend.gender,
          });

    return {
      friend: {
        id: friend.id,
        kind: friend.kind,
        name: friend.name,
        initial: friend.initial,
        roleLabel: friend.roleLabel,
        circle: friend.circle,
        accent: friend.accent,
        gender: friend.gender,
        personality: friend.personality,
        topics: friend.topics,
        domainTags: friend.domainTags,
        city: friend.city,
        bio: friend.bio,
        voicePreset: friend.voicePreset,
        openerEn: friend.openerEn,
        openerZh: friend.openerZh,
        openerSec: friend.openerSec,
        openerAudioUrl,
        interactionMode: friend.interactionMode,
        defaultSceneBrief: friend.defaultSceneBrief,
        starterOptions: parseStarterOptions(friend.starterOptions),
      },
      relation,
      activeConversation: activeConv,
    };
  });
}
