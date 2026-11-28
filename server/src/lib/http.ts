import { z } from 'zod';
import { redis } from '../db.js';

export class HttpError extends Error {
  statusCode: number;
  code: string;
  details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

/** 使用 Zod 校验入参，失败时抛出标准化 400 HttpError */
export function parseOrThrow<TSchema extends z.ZodTypeAny>(schema: TSchema, input: unknown): z.output<TSchema> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const msg = first ? `${first.path.join('.') || 'input'}: ${first.message}` : '请求参数不合法';
    throw new HttpError(400, 'VALIDATION_ERROR', msg, parsed.error.flatten());
  }
  return parsed.data as z.output<TSchema>;
}

/** 格式化指定时区下的 YYYY-MM-DD 日期字符串 */
export function toDateStringInTz(date: Date, timeZone = 'Asia/Shanghai'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }
}

/** 与 seed.ts 一致的北京时间当日 @db.Date 值（UTC 零点） */
export function todayCNDate(now = new Date()): Date {
  const dateStr = toDateStringInTz(now, 'Asia/Shanghai');
  return new Date(`${dateStr}T00:00:00Z`);
}

/** 计算北京时间次日 00:00:00 对应的 Date（用于第 2 天解锁完整列表） */
export function nextDayMidnightCN(now = new Date()): Date {
  const cnDateStr = toDateStringInTz(now, 'Asia/Shanghai');
  const cnMidnight = new Date(`${cnDateStr}T00:00:00+08:00`);
  return new Date(cnMidnight.getTime() + 24 * 60 * 60 * 1000);
}

/** 获取指定时区下的当天分钟数（0 ~ 1439） */
export function getLocalMinutesInTz(date: Date, timeZone = 'Asia/Shanghai'): number {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(date);
  } catch {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Shanghai',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(date);
  }
  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0';
  const minStr = parts.find((p) => p.type === 'minute')?.value ?? '0';
  const hour = Number(hourStr) % 24;
  const minute = Number(minStr) % 60;
  return hour * 60 + minute;
}

/** 计算指定时区当日 00:00:00 对应的准确 UTC 时间戳（不硬编码 +08:00） */
export function startOfDayInTz(date: Date, timeZone = 'Asia/Shanghai'): Date {
  const safeTz = (() => {
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone }).format(date);
      return timeZone;
    } catch {
      return 'Asia/Shanghai';
    }
  })();
  const localDateStr = toDateStringInTz(date, safeTz);
  const guessUtc = new Date(`${localDateStr}T00:00:00Z`);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(guessUtc);
  const getNum = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const tzAtGuessUtcMs = Date.UTC(
    getNum('year'),
    getNum('month') - 1,
    getNum('day'),
    getNum('hour') % 24,
    getNum('minute'),
    getNum('second'),
  );
  const offsetMs = tzAtGuessUtcMs - guessUtc.getTime();
  return new Date(guessUtc.getTime() - offsetMs);
}

/** 解析 HH:mm 为分钟数，非法输入回退到 0 */
export function parseHHMM(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return 0;
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const min = Math.min(59, Math.max(0, Number(m[2])));
  return h * 60 + min;
}

/** 按 Unicode 字符数安全截断，确保不超过数据库 VarChar 限制 */
export function truncateChars(text: string, maxChars: number): string {
  return Array.from(text.trim()).slice(0, maxChars).join('');
}

async function ensureRedisConnected(): Promise<boolean> {
  try {
    if (redis.status === 'ready') return true;
    if (redis.status === 'wait') {
      await redis.connect();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function redisGetSafe(key: string): Promise<string | null> {
  try {
    if (!(await ensureRedisConnected())) return null;
    return await redis.get(key);
  } catch {
    return null;
  }
}

export async function redisSetSafe(key: string, value: string, ttlSeconds?: number): Promise<void> {
  try {
    if (!(await ensureRedisConnected())) return;
    if (ttlSeconds && ttlSeconds > 0) {
      await redis.set(key, value, 'EX', ttlSeconds);
    } else {
      await redis.set(key, value);
    }
  } catch {
    // Redis 不可用时静默降级，不阻断主流程
  }
}

export async function redisIncrDailySafe(key: string, ttlSeconds = 48 * 3600): Promise<number | null> {
  try {
    if (!(await ensureRedisConnected())) return null;
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, ttlSeconds);
    }
    return count;
  } catch {
    return null;
  }
}

export type StarterOption = {
  level: 1 | 2 | 3;
  en: string;
  zh: string;
  stanceZh?: string;
  chunk?: string;
  chunkId?: string | null;
};

export type SceneBrief = {
  mode: 'CASUAL' | 'SCENARIO';
  tag: string;
  userRole?: string;
  background: string;
  topicFocus?: string;
  goal?: string;
  talkAngles?: string[];
  suggestedPhrase?: string;
};

/** 剥离旧版 background 末尾拼接的「（可顺手试试「...」）」提示 */
function splitLegacySuggestedPhrase(rawBackground: string): {
  background: string;
  legacySuggestedPhrase?: string;
} {
  const match = rawBackground.match(/[（(]可顺手试试「([^」]+)」[）)]\s*$/);
  if (!match) return { background: rawBackground };
  const cleaned = rawBackground.slice(0, match.index).trim();
  const phraseZh = match[1]?.trim();
  return {
    background: cleaned || rawBackground,
    ...(phraseZh ? { legacySuggestedPhrase: `可顺手表达「${phraseZh}」` } : {}),
  };
}

/** 安全解析前置设定 JSON */
export function parseSceneBrief(raw: unknown): SceneBrief | null {
  if (!raw) return null;
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object') obj = parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  } else if (typeof raw === 'object') {
    obj = raw as Record<string, unknown>;
  }
  if (!obj) return null;
  const rawBackground = typeof obj.background === 'string' ? obj.background.trim() : '';
  if (!rawBackground) return null;
  const { background, legacySuggestedPhrase } = splitLegacySuggestedPhrase(rawBackground);
  const mode = obj.mode === 'CASUAL' ? 'CASUAL' : 'SCENARIO';
  const tag = typeof obj.tag === 'string' && obj.tag.trim()
    ? obj.tag.trim()
    : mode === 'SCENARIO' ? '情景演练' : '日常闲聊';
  const userRole = typeof obj.userRole === 'string' && obj.userRole.trim() ? obj.userRole.trim() : undefined;
  const topicFocus = typeof obj.topicFocus === 'string' && obj.topicFocus.trim() ? obj.topicFocus.trim() : undefined;
  const goal = typeof obj.goal === 'string' && obj.goal.trim() ? obj.goal.trim() : undefined;
  const talkAngles = Array.isArray(obj.talkAngles)
    ? obj.talkAngles
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim())
        .slice(0, 4)
    : undefined;
  const suggestedPhrase =
    typeof obj.suggestedPhrase === 'string' && obj.suggestedPhrase.trim()
      ? obj.suggestedPhrase.trim()
      : legacySuggestedPhrase;
  return {
    mode,
    tag,
    ...(userRole ? { userRole } : {}),
    background,
    ...(topicFocus ? { topicFocus } : {}),
    ...(goal ? { goal } : {}),
    ...(talkAngles && talkAngles.length > 0 ? { talkAngles } : {}),
    ...(suggestedPhrase ? { suggestedPhrase } : {}),
  };
}

/** 将前置设定格式化为单行中文摘要（供兜底显示或日志使用） */
export function formatSceneBriefSummary(brief: SceneBrief): string {
  const parts = [brief.tag];
  if (brief.userRole) parts.push(`你的身份：${brief.userRole}`);
  parts.push(brief.background);
  if (brief.topicFocus) parts.push(`当前话题：${brief.topicFocus}`);
  if (brief.goal) parts.push(`目标：${brief.goal}`);
  return parts.join(' · ');
}

/** 安全解析好友的 starterOptions JSON */
export function parseStarterOptions(raw: unknown): StarterOption[] {
  if (!Array.isArray(raw)) return [];
  const list: StarterOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const levelNum = Number(obj.level);
    const level: 1 | 2 | 3 = levelNum === 1 ? 1 : levelNum === 3 ? 3 : 2;
    const en = typeof obj.en === 'string' ? obj.en : '';
    const zh = typeof obj.zh === 'string' ? obj.zh : '';
    if (!en) continue;
    list.push({
      level,
      en,
      zh,
      stanceZh: typeof obj.stanceZh === 'string' && obj.stanceZh.trim() ? obj.stanceZh.trim() : undefined,
      chunk: typeof obj.chunk === 'string' ? obj.chunk : undefined,
      chunkId: typeof obj.chunkId === 'string' ? obj.chunkId : null,
    });
  }
  return list.sort((a, b) => a.level - b.level);
}
