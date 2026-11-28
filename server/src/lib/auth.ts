import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { User } from '@prisma/client';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { HttpError, redisIncrDailySafe, startOfDayInTz, toDateStringInTz } from './http.js';

const TOKEN_PREFIX = 'kt1';
const DEFAULT_TOKEN_TTL_SEC = 30 * 24 * 3600;

function signPayload(payloadB64: string): string {
  return createHmac('sha256', config.auth.tokenSecret)
    .update(payloadB64)
    .digest('base64url');
}

/** 签发带 HMAC-SHA256 签名和有效期的会话令牌（格式：kt1.<payload>.<sig>） */
export function issueAuthToken(userId: string, ttlSeconds = DEFAULT_TOKEN_TTL_SEC): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payloadB64 = Buffer.from(JSON.stringify({ sub: userId, exp }), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64);
  return `${TOKEN_PREFIX}.${payloadB64}.${sig}`;
}

/** 校验签名令牌，成功返回 userId，篡改/过期返回 null */
export function verifyAuthToken(token: string, nowSec = Math.floor(Date.now() / 1000)): string | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return null;
  const [, payloadB64, sig] = parts;
  if (!payloadB64 || !sig) return null;

  const expected = signPayload(payloadB64);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      sub?: unknown;
      exp?: unknown;
    };
    if (typeof parsed.sub !== 'string' || !parsed.sub.trim()) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < nowSec) return null;
    return parsed.sub.trim();
  } catch {
    return null;
  }
}

export function isSignedAuthToken(value: string): boolean {
  return value.trim().startsWith(`${TOKEN_PREFIX}.`);
}

/**
 * 解析当前请求的用户 ID：
 * 1. 优先校验 `Authorization: Bearer kt1.<payload>.<sig>`（篡改或过期直接 401）
 * 2. 兼容开发/内测期 `x-user-id` / 非签名 Bearer / `?userId=`（可通过 AUTH_ALLOW_LEGACY_USER_ID=false 关闭）
 * 3. 默认回落内测体验账号 `demo_user`（仅 legacy 模式开启时）
 */
export function resolveUserId(req: FastifyRequest): string {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const token = auth.slice(7).trim();
    if (token) {
      if (isSignedAuthToken(token)) {
        const verified = verifyAuthToken(token);
        if (!verified) {
          throw new HttpError(401, 'INVALID_TOKEN', '登录凭证已失效，请重新登录');
        }
        return verified;
      }
      if (config.auth.allowLegacyUserIdHeader) {
        return token;
      }
      throw new HttpError(401, 'TOKEN_REQUIRED', '请使用有效登录凭证访问');
    }
  }

  if (config.auth.allowLegacyUserIdHeader) {
    const headerId = req.headers['x-user-id'];
    if (typeof headerId === 'string' && headerId.trim()) {
      return headerId.trim();
    }

    const query = req.query as Record<string, unknown> | undefined;
    if (query && typeof query.userId === 'string' && query.userId.trim()) {
      return query.userId.trim();
    }

    return 'demo_user';
  }

  throw new HttpError(401, 'UNAUTHORIZED', '请先登录后再继续');
}

/** 获取用户记录；若为默认内测账号 demo_user 且尚未建档则自动初始化 */
export async function requireUser(userId: string): Promise<User> {
  const existing = await prisma.user.findUnique({ where: { id: userId } });
  if (existing) return existing;

  if (userId === 'demo_user') {
    return prisma.user.upsert({
      where: { id: 'demo_user' },
      create: {
        id: 'demo_user',
        nickname: '内测体验账号',
        avatarInitial: '我',
        focusCircle: 'TRADE',
      },
      update: {},
    });
  }

  throw new HttpError(404, 'USER_NOT_FOUND', `用户 ${userId} 不存在`);
}

/**
 * 每日 AI 互动额度与短时防刷校验（复用 User.dailyQuota 与 User.vipTier）
 * - VIP 账号自动扩容 5 倍；内测 demo_user 至少 120 次/天避免测试受阻
 * - 优先走 Redis 原子计数，Redis 不可用时平滑回落到数据库当日消息计数
 */
export async function enforceDailyAiQuota(
  user: Pick<User, 'id' | 'dailyQuota' | 'vipTier' | 'timezone'>,
  bucket: 'chat' | 'assist' = 'chat',
  now = new Date(),
): Promise<{ used: number; limit: number }> {
  const baseLimit = Math.max(10, user.dailyQuota || 30);
  const tierLimit = user.vipTier > 0 ? baseLimit * 5 : baseLimit;
  const effectiveLimit =
    user.id === 'demo_user'
      ? Math.max(tierLimit, 120)
      : bucket === 'assist'
        ? tierLimit * 2
        : tierLimit;

  if (!config.auth.enforceDailyQuota) {
    return { used: 0, limit: effectiveLimit };
  }

  const tz = user.timezone || 'Asia/Shanghai';
  const dateKey = toDateStringInTz(now, tz);

  // 短时突发防刷（每分钟最多 20 次请求）
  const minuteSlot = Math.floor(now.getTime() / 60_000);
  const minuteCount = await redisIncrDailySafe(`ktalk:rl:min:${user.id}:${minuteSlot}`, 90);
  if (minuteCount !== null && minuteCount > 20) {
    throw new HttpError(429, 'RATE_LIMITED', '发消息太快啦，稍微歇几秒再继续');
  }

  const redisKey = `ktalk:quota:${bucket}:${user.id}:${dateKey}`;
  const redisUsed = await redisIncrDailySafe(redisKey, 36 * 3600);
  if (redisUsed !== null) {
    if (redisUsed > effectiveLimit) {
      throw new HttpError(
        429,
        'DAILY_QUOTA_EXCEEDED',
        `今日开口对话额度已达上限（${effectiveLimit} 轮），明天再来继续聊吧`,
      );
    }
    return { used: redisUsed, limit: effectiveLimit };
  }

  // Redis 不可用时仅对主对话查数据库兜底
  if (bucket === 'chat') {
    const dayStart = startOfDayInTz(now, tz);
    const dbUsed = await prisma.message.count({
      where: {
        sender: 'USER',
        blockedChinese: false,
        createdAt: { gte: dayStart },
        conversation: { userId: user.id },
      },
    });
    if (dbUsed >= effectiveLimit) {
      throw new HttpError(
        429,
        'DAILY_QUOTA_EXCEEDED',
        `今日开口对话额度已达上限（${effectiveLimit} 轮），明天再来继续聊吧`,
      );
    }
    return { used: dbUsed + 1, limit: effectiveLimit };
  }

  return { used: 1, limit: effectiveLimit };
}
