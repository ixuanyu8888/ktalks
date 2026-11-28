import type { Chunk, FocusCircle, Friend, InteractionMode, PersonaType, Prisma, Reading, User } from '@prisma/client';
import { prisma } from '../db.js';
import { parseSceneBrief, truncateChars, type SceneBrief } from '../lib/http.js';

export type UserPersonaContext = {
  englishName?: string | null;
  nickname?: string | null;
  personaType?: PersonaType | null;
  focusCircle?: FocusCircle | null;
  interests: string[];
  personaBio?: string | null;
  basicProfile?: Prisma.JsonObject;
  globalMemory?: string | null;
};

export type PersonaPatch = {
  englishName?: string | null;
  personaType?: PersonaType | null;
  interests?: string[];
  personaBio?: string | null;
  globalMemoryNote?: string | null;
  focusCircle?: FocusCircle | null;
};

export type MissingPersonaSlot = 'englishName' | 'occupation_or_goal' | 'interests';

export const MAX_PROFILE_INTERESTS = 8;

export const PERSONA_TYPE_META: Record<
  PersonaType,
  { label: string; shortLabel: string; defaultCircle: FocusCircle; promptDesc: string }
> = {
  DAILY_DOMESTIC: {
    label: '国内日常 · 单纯练口语',
    shortLabel: '国内日常',
    defaultCircle: 'SOCIAL',
    promptDesc:
      'Lives in China in a non-foreign-trade everyday setting and wants relaxed, practical spoken English for daily life and casual chats (no foreign trade jargon).',
  },
  GENERAL_WORK: {
    label: '通用职场 · 开会与协作',
    shortLabel: '通用职场',
    defaultCircle: 'TRADE',
    promptDesc:
      'Works in a regular domestic or cross-border office role (not foreign trade); wants natural English for daily life plus general workplace communication like meetings, schedules, and teamwork (avoid freight/customs/container jargon).',
  },
  TRADE_GLOBAL: {
    label: '外贸 / 跨境 / 出海业务',
    shortLabel: '外贸出海',
    defaultCircle: 'TRADE',
    promptDesc:
      'Works in foreign trade, cross-border e-commerce, or global business dealing with overseas clients, quotes, shipments, and negotiations.',
  },
  ABROAD_PREP: {
    label: '出国旅行 / 留学 / 海外生活',
    shortLabel: '出国生活',
    defaultCircle: 'LIFE',
    promptDesc:
      'Preparing for overseas travel, study abroad, or living abroad; wants practical English for daily life, hotels, flights, dining, renting, and making overseas friends.',
  },
};

export const INTEREST_PRESETS = [
  '咖啡奶茶',
  '美食',
  '旅行',
  '追剧电影',
  '运动健身',
  'AI科技',
  '音乐播客',
  '读书',
  '养宠',
  '摄影穿搭',
] as const;

export type InterestTag = (typeof INTEREST_PRESETS)[number];

export type InterestTaxonomyEntry = {
  tag: InterestTag;
  pattern: RegExp;
  keywords: string[];
  domainTags: string[];
  readingCategories: string[];
  friendIds: string[];
};

/** 结构化兴趣映射表：同时驱动好友推荐、导演引擎、每日阅读与每日词块加权 */
export const INTEREST_TAXONOMY: InterestTaxonomyEntry[] = [
  {
    tag: '咖啡奶茶',
    pattern: /咖啡|拿铁|美式|奶茶|coffee|latte|milk tea|boba/i,
    keywords: ['咖啡', '拿铁', '美式', '奶茶', 'coffee', 'latte', 'cafe', 'flat white'],
    domainTags: ['coffee', 'social'],
    readingCategories: ['日常社交', '海外生活'],
    friendIds: ['sam', 'olivia'],
  },
  {
    tag: '美食',
    pattern: /美食|吃货|做饭|烘焙|探店|小吃|火锅|foodie|cooking|baking|food|restaurant/i,
    keywords: ['美食', '探店', '小吃', '吃货', '餐厅', '做饭', '口味', 'food', 'restaurant', 'dumpling', 'dining'],
    domainTags: ['food', 'restaurant'],
    readingCategories: ['日常社交', '海外生活'],
    friendIds: ['zoe', 'grace'],
  },
  {
    tag: '旅行',
    pattern: /旅行|旅游|出游|日本|欧洲|泰国|海边|city\s*walk|travel|trip|vacation/i,
    keywords: ['旅行', '旅游', '出游', '航班', '酒店', '城市漫步', '露营', 'travel', 'trip', 'flight', 'hotel', 'lisbon'],
    domainTags: ['travel', 'outdoor', 'hotel', 'airport'],
    readingCategories: ['海外生活', '日常社交'],
    friendIds: ['maya', 'jake', 'megan', 'tom'],
  },
  {
    tag: '追剧电影',
    pattern: /追剧|美剧|英剧|电影|看剧|剧集|好剧|动漫|netflix|movies?|shows?|series|drama|anime/i,
    keywords: ['追剧', '剧集', '好剧', '电影', '美剧', '英剧', 'shows', 'movie', 'series', 'film'],
    domainTags: ['entertainment', 'social', 'books'],
    readingCategories: ['日常社交'],
    friendIds: ['sam', 'noah', 'olivia'],
  },
  {
    tag: '运动健身',
    pattern: /跑步|健身|瑜伽|游泳|打球|徒步|露营|爬山|运动|running|gym|workout|yoga|hik(e|ing)|fitness|basketball|football|soccer/i,
    keywords: ['运动', '健身', '跑步', '晨跑', '徒步', '爬山', '露营', '球赛', '私教', 'fitness', 'outdoor', 'hike', 'run', 'workout'],
    domainTags: ['fitness', 'outdoor', 'health', 'sports'],
    readingCategories: ['日常社交', '海外生活'],
    friendIds: ['chloe', 'jake', 'lisa', 'liam'],
  },
  {
    tag: 'AI科技',
    pattern: /(?<![a-z])ai(?![a-z])|科技|数码|编程|写代码|极客|效率|软件|tech|coding|gadgets?|software|productivity/i,
    keywords: ['ai', '科技', '数码', '极客', '效率', '工具', '产品', 'software', 'tech', 'minimal', 'digital', 'algorithm'],
    domainTags: ['tech', 'productivity', 'design'],
    readingCategories: ['科技趋势', '职场沟通'],
    friendIds: ['ben', 'ryan', 'sophia'],
  },
  {
    tag: '音乐播客',
    pattern: /音乐|听歌|播客|乐队|演唱会|music|podcast|concert|guitar/i,
    keywords: ['音乐', '播客', '听歌', '乐队', 'podcast', 'music', 'jazz'],
    domainTags: ['books', 'sports', 'social'],
    readingCategories: ['日常社交'],
    friendIds: ['noah', 'liam', 'sam'],
  },
  {
    tag: '读书',
    pattern: /读书|看书|小说|书单|书友|reading|books?|novels?/i,
    keywords: ['读书', '书友', '书单', '看书', '小说', '成长', 'books', 'book', 'reading'],
    domainTags: ['books', 'learning', 'career'],
    readingCategories: ['职场沟通', '日常社交'],
    friendIds: ['noah', 'olivia'],
  },
  {
    tag: '养宠',
    pattern: /养猫|养狗|小猫|小狗|猫咪|狗狗|宠物|养宠|cat|dog|pet|puppy|kitten/i,
    keywords: ['养宠', '宠物', '遛狗', '猫', '狗', 'pets', 'pet', 'dog', 'cat'],
    domainTags: ['pets', 'daily_life'],
    readingCategories: ['日常社交'],
    friendIds: ['mia'],
  },
  {
    tag: '摄影穿搭',
    pattern: /摄影|拍照|胶片|穿搭|看展|设计|审美|photo|photography|camera|fashion|design|art/i,
    keywords: ['摄影', '拍照', '穿搭', '审美', '设计', '街景', 'photo', 'design', 'art', 'style'],
    domainTags: ['design', 'branding', 'travel'],
    readingCategories: ['科技趋势', '日常社交'],
    friendIds: ['maya', 'elena'],
  },
];

const INTEREST_BY_TAG = new Map<string, InterestTaxonomyEntry>(
  INTEREST_TAXONOMY.map((entry) => [entry.tag, entry]),
);

/** 将零散中英文兴趣词归一化为标准胶囊标签，避免「咖啡」与「咖啡奶茶」同时重复出现 */
export function normalizeInterestTags(rawList: string[], limit = 6): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawList) {
    const clean = raw.trim();
    if (!clean) continue;
    const matched = INTEREST_TAXONOMY.find((item) => item.tag === clean || item.pattern.test(clean));
    const canonical = matched ? matched.tag : clean;
    const key = canonical.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(canonical);
    if (result.length >= limit) break;
  }
  return result;
}

const NON_NAME_WORDS = new Set([
  'a', 'an', 'the', 'so', 'very', 'just', 'still', 'really', 'pretty', 'busy', 'good', 'fine',
  'ok', 'okay', 'sorry', 'tired', 'happy', 'ready', 'here', 'there', 'home', 'back', 'in', 'out',
  'from', 'working', 'studying', 'living', 'doing', 'going', 'trying', 'looking', 'not', 'also',
  'actually', 'honestly', 'based', 'chinese', 'china', 'shanghai', 'beijing', 'shenzhen', 'chengdu',
  'hangzhou', 'guangzhou', 'designer', 'developer', 'engineer', 'student', 'teacher', 'manager',
  'doctor', 'lawyer', 'writer', 'freelancer',
]);

/** 强外贸专有标签（对国内日常与通用职场用户应过滤或大幅降权） */
const FOREIGN_TRADE_ONLY_TAGS = new Set([
  'foreign_trade', 'logistics', 'customs', 'stock', 'spec', 'after_sales',
]);

const GENERAL_WORK_FRIENDLY_TAGS = new Set([
  'general', 'teamwork', 'meeting', 'email', 'career', 'work_life', 'problem_solving', 'social', 'daily_life', 'tech', 'design',
]);

const FOREIGN_TRADE_ONLY_PHRASES = new Set([
  'cover the extra freight',
  'clear customs',
  'miss the cut-off',
  'split the shipment',
  'go through the specs',
  'lock in the price',
  'ballpark figure',
  'make up for the delay',
]);

export const GENERAL_WORK_TRACK_IDS = new Set(['office', 'cowork']);
export const FOREIGN_TRADE_ONLY_TRACK_IDS = new Set(['trade', 'logistics']);

export function toUserPersonaContext(
  user: Pick<
    User,
    'englishName' | 'nickname' | 'personaType' | 'focusCircle' | 'interests' | 'personaBio' | 'globalMemory'
  > & Partial<Pick<User, 'basicProfile'>>,
): UserPersonaContext {
  const profile = user.basicProfile;
  return {
    englishName: user.englishName,
    nickname: user.nickname,
    personaType: user.personaType,
    focusCircle: user.focusCircle,
    interests: Array.isArray(user.interests) ? user.interests : [],
    personaBio: user.personaBio,
    basicProfile: profile && typeof profile === 'object' && !Array.isArray(profile) ? profile : undefined,
    globalMemory: user.globalMemory,
  };
}

function getBasicProfileField(persona: UserPersonaContext, key: string): string | undefined {
  const value = persona.basicProfile?.[key];
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

export function resolveEffectivePersonaType(
  user: Pick<User, 'personaType' | 'focusCircle'>,
): PersonaType {
  if (user.personaType) return user.personaType;
  return inferDefaultPersonaTypeFromCircle(user.focusCircle);
}

/** 保持 personaType 与 focusCircle 双向一致，消除「我」页两套偏好冲突 */
export function syncCircleAndPersona(
  patch: { personaType?: PersonaType | null; focusCircle?: FocusCircle },
  existing: Pick<User, 'personaType' | 'focusCircle'>,
): { personaType?: PersonaType | null; focusCircle?: FocusCircle } {
  const out: { personaType?: PersonaType | null; focusCircle?: FocusCircle } = {};

  if (patch.personaType !== undefined) {
    out.personaType = patch.personaType;
    if (patch.personaType) {
      out.focusCircle = patch.focusCircle ?? PERSONA_TYPE_META[patch.personaType].defaultCircle;
    } else if (patch.focusCircle !== undefined) {
      out.focusCircle = patch.focusCircle;
    }
    return out;
  }

  if (patch.focusCircle !== undefined) {
    out.focusCircle = patch.focusCircle;
    if (patch.focusCircle === 'SOCIAL') {
      out.personaType = 'DAILY_DOMESTIC';
    } else if (patch.focusCircle === 'LIFE') {
      out.personaType = 'ABROAD_PREP';
    } else if (patch.focusCircle === 'TRADE') {
      out.personaType = existing.personaType === 'GENERAL_WORK' ? 'GENERAL_WORK' : 'TRADE_GLOBAL';
    }
  }

  return out;
}

export function getDisplayCallName(persona?: UserPersonaContext | null): string | null {
  if (!persona) return null;
  const en = persona.englishName?.trim();
  if (en) return en;
  const nick = persona.nickname?.trim();
  if (nick && !['开聊学员', '内测体验账号', '我'].includes(nick)) return nick;
  return null;
}

export function getMissingPersonaSlots(persona?: UserPersonaContext | null): MissingPersonaSlot[] {
  if (!persona) return ['englishName', 'occupation_or_goal', 'interests'];
  const missing: MissingPersonaSlot[] = [];
  if (!persona.englishName?.trim()) missing.push('englishName');
  if (!getBasicProfileField(persona, 'occupation') && !getBasicProfileField(persona, 'recentPlan') &&
      !persona.personaBio?.trim() && !persona.globalMemory?.trim()) {
    missing.push('occupation_or_goal');
  }
  if (!persona.interests || persona.interests.length === 0) missing.push('interests');
  return missing;
}

export function hasAnyPersonaInfo(persona?: UserPersonaContext | null): boolean {
  if (!persona) return false;
  return Boolean(
    persona.englishName?.trim() ||
    persona.personaType ||
    (persona.interests && persona.interests.length > 0) ||
    persona.personaBio?.trim(),
  );
}

/** 构造所有 AI 共享的用户底色 Prompt 区块 */
export function buildUserPersonaPromptBlock(
  persona?: UserPersonaContext | null,
  options: { mode: 'CASUAL' | 'SCENARIO' | 'EVA'; allowCuriosityNudge?: boolean } = { mode: 'CASUAL' },
): string {
  if (!persona) return '';
  const lines: string[] = [];
  const callName = getDisplayCallName(persona);
  const typeMeta = persona.personaType ? PERSONA_TYPE_META[persona.personaType] : null;

  lines.push('Learner Profile Card (ground all personalization in these facts; never invent unstated personal facts):');
  if (callName) {
    lines.push(`- Name to call the learner naturally: "${callName}"`);
  }
  if (typeMeta) {
    lines.push(`- Learner background & goal: ${typeMeta.promptDesc}`);
  } else if (persona.focusCircle === 'SOCIAL') {
    lines.push('- Learner background & goal: Everyday Chinese adult practicing relaxed cross-timezone conversational English.');
  } else if (persona.focusCircle === 'LIFE') {
    lines.push('- Learner background & goal: Practicing practical overseas travel and daily life English.');
  }
  if (persona.interests.length > 0) {
    lines.push(`- Interests: ${persona.interests.join(', ')}`);
  }
  if (persona.personaBio?.trim()) {
    lines.push(`- Self-intro / industry / plans: ${persona.personaBio.trim()}`);
  }
  const basicFields = [
    ['gender', 'Gender'], ['city', 'City'], ['occupation', 'Occupation'], ['recentPlan', 'Recent plans'],
  ];
  for (const [key, label] of basicFields) {
    const value = getBasicProfileField(persona, key);
    if (value) lines.push(`- ${label} (provided by the learner): ${JSON.stringify(value)}`);
  }
  if (persona.globalMemory?.trim()) {
    lines.push(`- Verified facts learned from past chats: ${persona.globalMemory.trim()}`);
  }

  const workBackground = getBasicProfileField(persona, 'occupation') ?? persona.personaBio?.trim();
  if (
    options.mode === 'SCENARIO' &&
    (persona.personaType === 'TRADE_GLOBAL' || persona.personaType === 'GENERAL_WORK') &&
    workBackground
  ) {
    lines.push(
      `- Work adaptation: adapt project/business details naturally to fit the learner's real background (${JSON.stringify(workBackground)}) instead of inventing unrelated products.`,
    );
  }

  if (options.mode === 'CASUAL' && options.allowCuriosityNudge) {
    const missing = getMissingPersonaSlots(persona);
    if (missing.length > 0) {
      const slot = missing[0];
      const nudgeMap: Record<MissingPersonaSlot, string> = {
        englishName:
          'Optional gentle curiosity (only if natural in this turn): you do not know what English name or nickname to call them yet—you may casually ask once what they prefer to be called.',
        occupation_or_goal:
          'Optional gentle curiosity (only if natural in this turn): you do not yet know what kind of work/study keeps them busy—you may casually ask once in a friendly way.',
        interests:
          'Optional gentle curiosity (only if natural in this turn): you do not yet know what hobbies or ways to unwind they enjoy—you may casually ask once.',
      };
      lines.push(`- ${nudgeMap[slot]} NEVER ask more than one personal question in a turn, and never sound like a form or interview.`);
    }
  }

  return lines.join('\n');
}

/** 将前置设定条格式化为 AI Prompt（与聊天页顶部悬浮背景卡 100% 同源） */
export function buildSceneBriefPromptBlock(brief?: SceneBrief | null): string {
  if (!brief) return '';
  if (brief.mode === 'CASUAL') {
    const parts = [
      `Current chat context shown on the learner's top card: [${brief.tag}] ${brief.background}`,
      brief.topicFocus ? `- Current topic focus: ${brief.topicFocus}` : '',
      brief.talkAngles?.length ? `- Natural directions the learner may take: ${brief.talkAngles.join(' / ')}` : '',
      'Keep the conversation natural, relaxed, and easy to reply to.',
    ];
    return parts.filter(Boolean).join('\n');
  }
  const parts = [
    'Shared Scene Brief (the learner sees this exact card pinned at the top of the chat—stay 100% consistent with it):',
    `- Scenario: ${brief.tag}`,
    brief.userRole ? `- Learner's role: ${brief.userRole}` : '',
    `- Situation: ${brief.background}`,
    brief.topicFocus ? `- Current focus: ${brief.topicFocus}` : '',
    brief.goal ? `- Learner's goal: ${brief.goal}` : '',
    brief.talkAngles?.length ? `- Possible reply angles shown to learner: ${brief.talkAngles.join(' / ')}` : '',
  ];
  return parts.filter(Boolean).join('\n');
}

/** 合并跨好友共享的真实生活记忆（上限 160 字符，去重） */
export function mergeGlobalMemory(note: string, previous?: string | null): string {
  const merged: string[] = [];
  let length = 0;
  for (const part of [note, ...(previous?.split('；') ?? [])]) {
    const entry = part.trim().replace(/[；;]+/g, '，');
    if (!entry || merged.some((item) => item.toLowerCase() === entry.toLowerCase())) continue;
    const nextLength = length + Array.from(entry).length + (merged.length ? 1 : 0);
    if (nextLength > 160) break;
    merged.push(entry);
    length = nextLength;
  }
  return merged.join('；');
}

/** 推导默认 PersonaType（当引导页或用户仅选了圈层时） */
export function inferDefaultPersonaTypeFromCircle(circle?: FocusCircle | null): PersonaType {
  if (circle === 'SOCIAL') return 'DAILY_DOMESTIC';
  if (circle === 'LIFE') return 'ABROAD_PREP';
  return 'TRADE_GLOBAL';
}

/** 判断文本与领域标签与用户兴趣标签的贴合度（0 ~ 3+） */
export function scoreTextByInterests(
  text: string,
  domainTags: string[],
  interests: string[],
  category?: string | null,
): number {
  if (!interests?.length) return 0;
  const lowerText = text.toLowerCase();
  const tagSet = new Set(domainTags.map((t) => t.toLowerCase()));
  let score = 0;

  for (const rawInterest of interests) {
    const entry = INTEREST_BY_TAG.get(rawInterest);
    if (entry) {
      let matched = false;
      if (entry.domainTags.some((dt) => tagSet.has(dt))) {
        score += 1.0;
        matched = true;
      }
      if (entry.keywords.some((kw) => lowerText.includes(kw.toLowerCase()))) {
        score += matched ? 0.45 : 0.9;
        matched = true;
      }
      if (category && entry.readingCategories.includes(category)) {
        score += 0.3;
      }
    } else if (rawInterest.trim()) {
      const needle = rawInterest.trim().toLowerCase();
      if (lowerText.includes(needle)) score += 0.8;
    }
  }
  return Number(score.toFixed(3));
}

/** 判断某词块是否属于强外贸专有表达（非外贸用户应过滤/降权） */
export function isForeignTradeOnlyChunk(
  chunk: Pick<Chunk, 'canonicalForm' | 'circle' | 'domainTags' | 'category'>,
): boolean {
  const lower = chunk.canonicalForm.trim().toLowerCase();
  if (FOREIGN_TRADE_ONLY_PHRASES.has(lower)) return true;
  const tags = chunk.domainTags.map((t) => t.toLowerCase());
  const hasTradeTag = tags.some((t) => FOREIGN_TRADE_ONLY_TAGS.has(t));
  const hasGeneralTag = tags.some((t) => GENERAL_WORK_FRIENDLY_TAGS.has(t));
  return hasTradeTag && !hasGeneralTag;
}

/** 按用户资料卡给词块打分（负数表示与当前定位冲突，应过滤或垫底） */
export function scoreChunkForPersona(
  chunk: Pick<Chunk, 'canonicalForm' | 'zh' | 'circle' | 'domainTags' | 'category'>,
  user: Pick<User, 'personaType' | 'focusCircle' | 'interests'>,
): number {
  const pType = resolveEffectivePersonaType(user);
  const tradeOnly = isForeignTradeOnlyChunk(chunk);
  const tags = new Set(chunk.domainTags.map((t) => t.toLowerCase()));
  let score = 0;

  if (pType === 'DAILY_DOMESTIC') {
    if (tradeOnly) return -10;
    if (chunk.circle === 'SOCIAL') score += 3.0;
    else if (chunk.circle === null) score += 2.2;
    else if (chunk.circle === 'LIFE') score += 0.8;
    else score -= 1.0;
  } else if (pType === 'GENERAL_WORK') {
    if (tradeOnly) return -10;
    const isWorkplace =
      tags.has('teamwork') || tags.has('meeting') || tags.has('email') || tags.has('career') || tags.has('work_life') || tags.has('problem_solving');
    if (isWorkplace) score += 3.2;
    else if (chunk.circle === null) score += 2.2;
    else if (chunk.circle === 'SOCIAL') score += 1.6;
    else if (chunk.circle === 'TRADE') score += 1.4;
    else score += 0.4;
  } else if (pType === 'ABROAD_PREP') {
    if (tradeOnly) return -6;
    if (chunk.circle === 'LIFE') score += 3.0;
    else if (chunk.circle === 'SOCIAL' || chunk.circle === null) score += 2.0;
    else score += 0.2;
  } else {
    // TRADE_GLOBAL
    if (chunk.circle === 'TRADE') score += 3.0;
    else if (chunk.circle === null) score += 2.0;
    else score += 0.8;
  }

  score += scoreTextByInterests(
    `${chunk.canonicalForm} ${chunk.zh} ${chunk.category ?? ''}`,
    chunk.domainTags,
    user.interests ?? [],
    chunk.category,
  );
  return Number(score.toFixed(3));
}

export function isChunkRelevantForPersona(
  chunk: Pick<Chunk, 'canonicalForm' | 'zh' | 'circle' | 'domainTags' | 'category'>,
  user: Pick<User, 'personaType' | 'focusCircle' | 'interests'>,
): boolean {
  return scoreChunkForPersona(chunk, user) >= 0;
}

/** 按用户资料卡与兴趣给阅读文章打分（确保国内日常/通用职场不被外贸文章刷屏） */
export function scoreReadingForPersona(
  reading: Pick<Reading, 'category' | 'circle' | 'enTitle' | 'zhTitle'> & {
    chunks?: Array<{ chunk: Pick<Chunk, 'domainTags'> }>;
  },
  user: Pick<User, 'personaType' | 'focusCircle' | 'interests'>,
): number {
  const pType = resolveEffectivePersonaType(user);
  const cat = reading.category;
  const text = `${reading.enTitle} ${reading.zhTitle} ${cat}`;
  const isHardTradeReading =
    cat.includes('外贸') ||
    /(port|freight|supply chain|factory audit|customs|shipment|export|supplier|packaging)/i.test(reading.enTitle);
  const domainTags = (reading.chunks ?? []).flatMap((c) => c.chunk.domainTags);
  let score = 0;

  if (pType === 'DAILY_DOMESTIC') {
    if (isHardTradeReading) score -= 8;
    else if (cat.includes('社交')) score += 3.2;
    else if (cat.includes('科技')) score += 2.4;
    else if (cat.includes('生活')) score += 1.6;
    else if (cat.includes('职场')) score += 0.6;
    else if (cat.includes('商业')) score -= 1.2;
  } else if (pType === 'GENERAL_WORK') {
    if (isHardTradeReading) score -= 8;
    else if (cat.includes('职场')) score += 3.4;
    else if (cat.includes('科技')) score += 2.6;
    else if (cat.includes('社交')) score += 1.6;
    else if (cat.includes('商业')) score += 1.2;
    else if (cat.includes('生活')) score += 0.5;
  } else if (pType === 'ABROAD_PREP') {
    if (isHardTradeReading) score -= 5;
    else if (cat.includes('生活')) score += 3.4;
    else if (cat.includes('社交')) score += 2.4;
    else if (cat.includes('科技')) score += 1.2;
    else score += 0.3;
  } else {
    // TRADE_GLOBAL
    if (cat.includes('外贸') || cat.includes('商业') || cat.includes('职场')) score += 3.2;
    else if (cat.includes('科技')) score += 1.6;
    else score += 0.8;
  }

  score += scoreTextByInterests(text, domainTags, user.interests ?? [], cat) * 1.4;
  return Number(score.toFixed(3));
}

export function isReadingRelevantForPersona(
  reading: Pick<Reading, 'category' | 'circle' | 'enTitle' | 'zhTitle'> & {
    chunks?: Array<{ chunk: Pick<Chunk, 'domainTags'> }>;
  },
  user: Pick<User, 'personaType' | 'focusCircle' | 'interests'>,
): boolean {
  return scoreReadingForPersona(reading, user) > -2;
}

/** 按用户资料卡给句型主线打分（区分 GENERAL_WORK 职场协作 vs TRADE_GLOBAL 外贸交期） */
export function scoreTrackForUser(
  track: { id: string; title: string; circle: FocusCircle; sortOrder?: number },
  user: Pick<User, 'personaType' | 'focusCircle' | 'interests'>,
): number {
  const pType = resolveEffectivePersonaType(user);
  let score = 0;

  if (pType === 'GENERAL_WORK') {
    if (GENERAL_WORK_TRACK_IDS.has(track.id)) score += 10;
    else if (track.circle === 'SOCIAL') score += 4;
    else if (FOREIGN_TRADE_ONLY_TRACK_IDS.has(track.id)) score -= 2;
    else score += 1;
  } else if (pType === 'TRADE_GLOBAL') {
    if (FOREIGN_TRADE_ONLY_TRACK_IDS.has(track.id)) score += 10;
    else if (GENERAL_WORK_TRACK_IDS.has(track.id)) score += 6;
    else score += 1;
  } else if (pType === 'ABROAD_PREP') {
    if (track.circle === 'LIFE') score += 10;
    else if (track.circle === 'SOCIAL') score += 5;
    else score += 0;
  } else {
    // DAILY_DOMESTIC
    if (track.circle === 'SOCIAL') score += 10;
    else if (GENERAL_WORK_TRACK_IDS.has(track.id)) score += 3;
    else if (track.circle === 'LIFE') score += 2;
    else score -= 3;
  }

  score += scoreTextByInterests(track.title, [], user.interests ?? []);
  return score;
}

export function pickPreferredTrackForUser<
  T extends { id: string; title: string; circle: FocusCircle; sortOrder?: number },
>(tracks: T[], user: Pick<User, 'personaType' | 'focusCircle' | 'interests'>): T | null {
  if (!tracks.length) return null;
  return [...tracks].sort(
    (a, b) =>
      scoreTrackForUser(b, user) - scoreTrackForUser(a, user) ||
      (a.sortOrder ?? 0) - (b.sortOrder ?? 0),
  )[0] ?? null;
}

/** 按用户资料卡 + 兴趣标签为好友综合打分（复用于人脉推荐、导演引擎、阅读/笔记选好友） */
export function scoreFriendForUser(
  friend: Pick<Friend, 'id' | 'kind' | 'roleLabel' | 'circle' | 'interactionMode' | 'bio' | 'topics' | 'domainTags'>,
  user: Pick<User, 'personaType' | 'focusCircle' | 'interests'>,
): number {
  if (friend.kind === 'TEACHER') return -100;
  const pType = resolveEffectivePersonaType(user);
  let score = 0;

  if (!isFriendAllowedForPersonaOutreach(friend, user)) {
    score -= 6;
  }

  if (pType === 'DAILY_DOMESTIC') {
    if (friend.interactionMode === 'CASUAL' && friend.circle === 'SOCIAL') score += 4.0;
    else if (friend.interactionMode === 'CASUAL') score += 2.6;
  } else if (pType === 'GENERAL_WORK') {
    if (friend.id === 'sophia' || friend.id === 'ryan') score += 4.5;
    else if (friend.id === 'elena') score += 3.2;
    else if (friend.interactionMode === 'CASUAL') score += 3.0;
  } else if (pType === 'ABROAD_PREP') {
    if (friend.circle === 'LIFE') score += 4.0;
    else if (friend.interactionMode === 'CASUAL') score += 2.8;
  } else {
    // TRADE_GLOBAL
    if (friend.circle === 'TRADE') score += 4.0;
    else if (friend.interactionMode === 'CASUAL') score += 2.2;
    else score += 1.0;
  }

  const interests = user.interests ?? [];
  if (interests.length > 0) {
    const friendText = `${friend.roleLabel} ${friend.bio ?? ''} ${friend.topics.join(' ')}`;
    score += scoreTextByInterests(friendText, friend.domainTags, interests) * 1.6;
    for (const tag of interests) {
      const entry = INTEREST_BY_TAG.get(tag);
      if (entry?.friendIds.includes(friend.id)) {
        score += 1.5;
      }
    }
  }

  return Number(score.toFixed(3));
}

/** 统一从好友池选出最贴合用户资料卡与当前内容语境的好友 */
export function pickBestFriendForPersona<
  T extends Pick<Friend, 'id' | 'kind' | 'roleLabel' | 'circle' | 'interactionMode' | 'bio' | 'topics' | 'domainTags'>,
>(
  friends: T[],
  user: Pick<User, 'personaType' | 'focusCircle' | 'interests'>,
  context?: {
    circle?: FocusCircle | null;
    domainTags?: string[];
    textHint?: string;
    fallbackFriendId?: string | null;
  },
): T | null {
  const allowed = friends.filter((f) => f.kind === 'FRIEND' && isFriendAllowedForPersonaOutreach(f, user));
  const pool = allowed.length > 0 ? allowed : friends.filter((f) => f.kind === 'FRIEND');
  if (!pool.length) return null;

  const ctxTags = new Set((context?.domainTags ?? []).map((t) => t.toLowerCase()));
  const hintLower = (context?.textHint ?? '').toLowerCase();

  let best = pool[0];
  let bestScore = -Infinity;
  for (const f of pool) {
    let score = scoreFriendForUser(f, user);
    if (context?.circle && f.circle === context.circle) score += 1.8;
    if (ctxTags.size > 0) {
      const overlap = f.domainTags.filter((t) => ctxTags.has(t.toLowerCase())).length;
      score += overlap * 1.4;
    }
    if (hintLower) {
      if ((hintLower.includes('科技') || hintLower.includes('ai')) && f.id === 'ben') score += 2.8;
      if (hintLower.includes('咖啡') && f.id === 'sam') score += 2.5;
      if ((hintLower.includes('租房') || hintLower.includes('暖气')) && f.id === 'hannah') score += 2.5;
      if ((hintLower.includes('酒店') || hintLower.includes('退房')) && f.id === 'megan') score += 2.5;
      if (hintLower.includes('美食') && f.id === 'zoe') score += 2.5;
    }
    if (context?.fallbackFriendId && f.id === context.fallbackFriendId) score += 0.6;
    if (score > bestScore) {
      bestScore = score;
      best = f;
    }
  }
  return best;
}

/** 为新会话的日常好友首句轻轻带入用户称呼（零延迟、保持原语音缓存可复用或自然合成） */
export function buildPersonalizedFriendOpener(
  friend: Pick<Friend, 'kind' | 'interactionMode' | 'openerEn' | 'openerZh'>,
  persona?: UserPersonaContext | null,
): { en: string; zh: string | null } {
  const en = friend.openerEn;
  const zh = friend.openerZh || null;
  if (friend.kind === 'TEACHER' || friend.interactionMode !== 'CASUAL') {
    return { en, zh };
  }
  const callName = getDisplayCallName(persona);
  if (!callName || en.toLowerCase().includes(callName.toLowerCase())) {
    return { en, zh };
  }
  if (/^(hey|hi|morning|good morning|good afternoon|mate)[,! ]/i.test(en)) {
    const personalizedEn = en.replace(/^(hey|hi|morning|good morning|good afternoon|mate)([,!])?/i, `$1 ${callName}$2`);
    const personalizedZh = zh
      ? zh.replace(/^(嘿|嗨|早安|早上好|下午好|纽约早安|哥们)([！!，,]?)/, `$1 ${callName}$2`)
      : zh;
    return { en: personalizedEn, zh: personalizedZh };
  }
  return {
    en: `Hey ${callName}! ${en}`,
    zh: zh ? `嘿 ${callName}！${zh}` : zh,
  };
}

/** 导演引擎门禁：根据用户资料卡决定哪些好友允许主动来信（防止国内普通人被陌生外贸/海外房东突袭） */
export function isFriendAllowedForPersonaOutreach(
  friend: Pick<Friend, 'id' | 'kind' | 'circle' | 'interactionMode'>,
  user: Pick<User, 'personaType' | 'focusCircle'>,
): boolean {
  if (friend.kind === 'TEACHER') return false;
  const pType = user.personaType;

  if (pType === 'DAILY_DOMESTIC') {
    return friend.kind === 'FRIEND' && friend.interactionMode === 'CASUAL';
  }
  if (pType === 'GENERAL_WORK') {
    return (
      friend.kind === 'FRIEND' &&
      (friend.interactionMode === 'CASUAL' || friend.id === 'elena')
    );
  }
  if (pType === 'ABROAD_PREP') {
    if (friend.kind === 'TEMP') return friend.circle === 'LIFE' || friend.circle === 'SOCIAL';
    return friend.interactionMode === 'CASUAL' || friend.circle === 'LIFE';
  }
  if (pType === 'TRADE_GLOBAL') {
    return true;
  }

  // 未显式选择 personaType 时按 focusCircle 保守兜底
  if (user.focusCircle === 'SOCIAL') {
    return friend.kind === 'FRIEND' && friend.interactionMode === 'CASUAL';
  }
  if (user.focusCircle === 'LIFE') {
    if (friend.kind === 'TEMP') return friend.circle !== 'TRADE';
    return friend.interactionMode === 'CASUAL' || friend.circle === 'LIFE';
  }
  return true;
}

/** 为新会话或新主动来信组装同源前置设定卡 */
export function buildSceneBriefForTopic(params: {
  friend: Pick<Friend, 'name' | 'roleLabel' | 'city' | 'circle' | 'interactionMode' | 'defaultSceneBrief'>;
  user: UserPersonaContext;
  followupSummary?: string | null;
  referrerName?: string | null;
  targetChunkZh?: string | null;
}): SceneBrief {
  const base = parseSceneBrief(params.friend.defaultSceneBrief);
  const mode: InteractionMode = params.friend.interactionMode;
  const suggestedPhrase = params.targetChunkZh?.trim()
    ? `可顺手表达「${params.targetChunkZh.trim()}」`
    : undefined;

  if (params.followupSummary?.trim()) {
    const cleanSummary = params.followupSummary.trim();
    if (mode === 'CASUAL') {
      return {
        mode: 'CASUAL',
        tag: '续接上次话题',
        background: base?.background ?? `${params.friend.city ?? '海外'}好友 ${params.friend.name}（${params.friend.roleLabel}），跨时区自然聊天`,
        topicFocus: `顺着上次聊到的「${cleanSummary}」，${params.friend.name} 来跟进最新近况了`,
        talkAngles: [
          '说说这件事最近的最新变化',
          '分享你现在的感受或新打算',
          `顺便问问 ${params.friend.name} 那边近况`,
        ],
        ...(suggestedPhrase ? { suggestedPhrase } : {}),
      };
    }
    return {
      mode: 'SCENARIO',
      tag: '情景续接',
      userRole: base?.userRole ?? `正在与 ${params.friend.name}（${params.friend.roleLabel}）对接的你`,
      background: `上次沟通进展：${cleanSummary}；现在 ${params.friend.name} 再次联系确认后续安排。`,
      topicFocus: `围绕「${cleanSummary}」同步当前进度，敲定接下来的具体细节`,
      goal: '顺着上次谈妥的进度继续确认细节并敲定下一步',
      talkAngles: [
        '同步这件事目前的最新进度',
        '确认还卡着或需要调整的细节',
        '约定接下来的时间节点或分工',
      ],
      ...(suggestedPhrase ? { suggestedPhrase } : {}),
    };
  }

  if (mode === 'CASUAL') {
    const matchedInterests = params.user.interests.slice(0, 2);
    const introPrefix = params.referrerName
      ? `${params.referrerName} 提起了你，于是 ${params.friend.name} 主动来打招呼 · `
      : '';
    if (matchedInterests.length > 0 && params.referrerName) {
      return {
        mode: 'CASUAL',
        tag: '日常闲聊 · 好友串场',
        background: `${introPrefix}${base?.background ?? `${params.friend.city ?? '海外'}好友跨时区日常聊天`}`,
        topicFocus: `从你感兴趣的「${matchedInterests.join(' / ')}」聊起，轻松互相认识一下`,
        talkAngles: [
          `聊聊你最近在「${matchedInterests[0]}」上的体验`,
          matchedInterests[1] ? `顺嘴提一句关于「${matchedInterests[1]}」的想法` : '回个轻松招呼并说说这周近况',
          `反问 ${params.friend.name} 在${params.friend.city ?? '海外'}的日常`,
        ],
        ...(suggestedPhrase ? { suggestedPhrase } : {}),
      };
    }
    const baseBg = base?.background ?? `${params.friend.city ?? '海外'}好友 ${params.friend.name}（${params.friend.roleLabel}），隔着时差轻松聊真实生活与工作近况`;
    if (params.targetChunkZh) {
      return {
        mode: 'CASUAL',
        tag: '日常闲聊 · 活学活用',
        background: `${introPrefix}${baseBg}`,
        topicFocus: base?.topicFocus ?? `先聊聊你最近的生活或工作节奏，再顺着 ${params.friend.name} 的话题展开`,
        talkAngles: base?.talkAngles?.length
          ? base.talkAngles
          : ['说说你今天或这周的真实状态', '回应对方抛出的具体小问题', `顺便反问 ${params.friend.name} 那边的近况`],
        ...(suggestedPhrase ? { suggestedPhrase } : {}),
      };
    }
    if (matchedInterests.length > 0) {
      return {
        mode: 'CASUAL',
        tag: base?.tag ?? '日常闲聊',
        background: `${introPrefix}${baseBg} · 贴合你的兴趣（${matchedInterests.join(' / ')}）`,
        topicFocus: base?.topicFocus ?? `先聊聊「${matchedInterests.join(' / ')}」或这周的生活节奏，轻松展开`,
        talkAngles: base?.talkAngles?.length
          ? base.talkAngles
          : ['说说你今天或这周的真实状态', `顺口提一句关于「${matchedInterests[0]}」的近况`, `顺便反问 ${params.friend.name} 那边的近况`],
      };
    }
    return {
      mode: 'CASUAL',
      tag: base?.tag ?? '日常闲聊',
      background: `${introPrefix}${baseBg}`,
      topicFocus: base?.topicFocus ?? `先聊聊你最近的生活或工作节奏，再顺着 ${params.friend.name} 的话题展开`,
      talkAngles: base?.talkAngles?.length
        ? base.talkAngles
        : ['说说你今天或这周的真实状态', '回应对方抛出的具体小问题', `顺便反问 ${params.friend.name} 那边的近况`],
    };
  }

  // SCENARIO
  const userBio = getBasicProfileField(params.user, 'occupation') ?? params.user.personaBio?.trim();
  let userRole = base?.userRole ?? `正在与 ${params.friend.name}（${params.friend.roleLabel}）沟通的你`;
  if (
    params.friend.circle === 'TRADE' &&
    (params.user.personaType === 'TRADE_GLOBAL' || params.user.personaType === 'GENERAL_WORK') &&
    userBio
  ) {
    userRole = `${truncateChars(userBio, 20)}（与 ${params.friend.name} 对接）`;
  }
  return {
    mode: 'SCENARIO',
    tag: base?.tag ?? `情景演练 · ${params.friend.roleLabel}`,
    userRole,
    background: base?.background ?? `${params.friend.name} 发来一条具体事务消息，需要你回应并敲定安排`,
    topicFocus: base?.topicFocus ?? `围绕 ${params.friend.name} 提出的具体事务给出明确回应`,
    goal: base?.goal ?? '清楚表达你的想法并敲定下一步安排',
    talkAngles: base?.talkAngles?.length
      ? base.talkAngles
      : ['先给出明确结论或态度', '补充一句原因或当前进度', '提出具体解决方案或时间节点'],
    ...(suggestedPhrase ? { suggestedPhrase } : {}),
  };
}

/** 将数据库里已有的旧版/缺失 sceneBrief 与好友最新版 defaultSceneBrief 补齐合并，供聊天页顶部悬浮卡展示 */
export function hydrateSceneBriefForDisplay(
  rawBrief: unknown,
  rawDefaultBrief: unknown,
  friend?: Pick<Friend, 'kind' | 'name' | 'roleLabel' | 'city' | 'interactionMode'> | null,
): SceneBrief | null {
  if (friend?.kind === 'TEACHER') return null;
  const stored = parseSceneBrief(rawBrief);
  const base = parseSceneBrief(rawDefaultBrief);

  if (!stored) return base;
  if (!base) return stored;

  const isLegacyUnstructured = !stored.topicFocus && !stored.talkAngles?.length;
  const isCustomContextTag =
    stored.tag === '续接上次话题' ||
    stored.tag === '情景续接' ||
    stored.tag.includes('实战') ||
    stored.tag.includes('读后');
  const shouldUpgradeBackground =
    isLegacyUnstructured &&
    !isCustomContextTag &&
    base.background.length > stored.background.length;

  return {
    ...stored,
    userRole: stored.userRole ?? base.userRole,
    background: shouldUpgradeBackground ? base.background : stored.background,
    topicFocus: stored.topicFocus ?? base.topicFocus,
    goal: stored.goal ?? base.goal,
    talkAngles: stored.talkAngles?.length ? stored.talkAngles : base.talkAngles,
    suggestedPhrase: stored.suggestedPhrase ?? base.suggestedPhrase,
  };
}

/** 检测一句英文/中文消息是否包含明显的个人背景自述信号（用于决定是否调 AI 静默提取） */
export function hasPersonaDisclosureSignal(text: string, source: 'EVA' | 'FRIEND'): boolean {
  const clean = text.trim();
  if (clean.length < 2) return false;
  if (source === 'EVA') {
    if (/怎么说|什么意思|怎么用|区别|翻译|造句|发音/.test(clean) && !/叫我|英文名|我在|我是|喜欢|想练|外贸|出国|上班|学生/.test(clean)) {
      return false;
    }
    return /叫我|我叫|英文名|名字|我是|我在|做.{1,8}|工作|上班|学生|读研|留学|出国|旅游|旅行|外贸|跨境|出海|喜欢|平时|爱好|兴趣|日常|口语|想练|下个月|打算|城市|成都|上海|北京|深圳|广州|杭州|武汉|南京|西安|重庆|call me|my name|i am |i'm |i work|i live|i like|i love/i.test(clean);
  }
  return /\b(call me|my name is|name's|i work|i'm a|i am a|i live in|i'm from|i am from|i'm based|i study|my job|i love|i really like|i enjoy|my hobby|hobbies|i have a (dog|cat)|going to (japan|london|europe|thailand|the us|uk|australia)|next month)\b/i.test(clean);
}

/** 零延迟本地规则提取用户资料卡增量（支持中英文；同时作为豆包不可用时的兜底） */
export function extractPersonaPatchHeuristic(text: string): PersonaPatch | null {
  const clean = text.trim();
  if (!clean) return null;

  const patch: PersonaPatch = {};
  let found = false;

  // 1) 提取称呼 / 英文名
  const namePatterns = [
    /(?:叫我|可以叫我|我叫|名字叫|英文名(?:是|叫)?)\s*[:：]?\s*([A-Za-z][A-Za-z' -]{1,18}|[\u4e00-\u9fa5]{1,4})/i,
    /\b(?:you can )?call me\s+([A-Z][a-z]{1,15})\b/i,
    /\bmy (?:english )?name(?:'s| is)\s+([A-Z][a-z]{1,15})\b/i,
    /\b(?:hi|hey),?\s*i(?:'m| am)\s+([A-Z][a-z]{1,15})\b/,
  ];
  for (const re of namePatterns) {
    const m = clean.match(re);
    const rawName = m?.[1]?.trim().replace(/[，。,.!?！？”"']+$/, '');
    if (rawName && !NON_NAME_WORDS.has(rawName.toLowerCase())) {
      patch.englishName = rawName;
      found = true;
      break;
    }
  }

  // 2) 提取现实定位
  if (/外贸|跨境|出口|工厂|货代|出海|亚马逊|独立站|foreign trade|export business/i.test(clean)) {
    patch.personaType = 'TRADE_GLOBAL';
    patch.focusCircle = 'TRADE';
    found = true;
  } else if (/留学|出国|移居|移民|签证|雅思|托福|去英国|去美国|去澳洲|去欧洲|study abroad|moving abroad/i.test(clean)) {
    patch.personaType = 'ABROAD_PREP';
    patch.focusCircle = 'LIFE';
    found = true;
  } else if (/外企|跨国|开会|汇报|程序员|开发|工程师|设计师|产品经理|运营|职场|developer|engineer|designer|product manager|office work/i.test(clean)) {
    patch.personaType = 'GENERAL_WORK';
    patch.focusCircle = 'TRADE';
    found = true;
  } else if (/国内日常|单纯(?:想)?(?:学|练)口语|日常口语|平时聊天|轻松聊|随便聊|大学生|在校生|上班族|daily conversation/i.test(clean)) {
    patch.personaType = 'DAILY_DOMESTIC';
    patch.focusCircle = 'SOCIAL';
    found = true;
  }

  // 3) 提取兴趣标签（复用结构化映射表）
  const interests: string[] = [];
  for (const item of INTEREST_TAXONOMY) {
    if (item.pattern.test(clean)) {
      interests.push(item.tag);
    }
  }
  if (interests.length > 0) {
    patch.interests = interests.slice(0, 4);
    found = true;
  }

  // 4) 提取简短背景 / 记忆
  const bioMatch = clean.match(
    /(?:我在[^，。,.!?！？]{2,20}|我是做[^，。,.!?！？]{2,18}|做[^，。,.!?！？]{2,14}(?:的|工作|行业)|下个月[^，。,.!?！？]{2,16}|i work (?:as|in) [^.,!?]{2,36}|i live in [^.,!?]{2,24}|i'm a [^.,!?]{2,28})/i,
  );
  if (bioMatch?.[0]) {
    const snippet = truncateChars(bioMatch[0].trim(), 48);
    patch.personaBio = snippet;
    patch.globalMemoryNote = truncateChars(snippet, 40);
    found = true;
  } else if (found && clean.length >= 6 && clean.length <= 60 && !/^[A-Za-z0-9\s,'".!?-]+$/.test(clean)) {
    const cleanedBio = clean
      .replace(/^(?:叫我|我叫|可以叫我)[A-Za-z\u4e00-\u9fa5\s]{1,12}[，,。\s]*/, '')
      .trim();
    if (cleanedBio.length >= 4) {
      patch.personaBio = truncateChars(cleanedBio, 60);
    }
  }

  return found ? patch : null;
}

/** 将增量资料卡安全写入 User 表（不覆盖用户已有信息，支持增量合并） */
export async function applyPersonaPatchToUser(
  userId: string,
  patch: PersonaPatch,
  options: { overwriteBio?: boolean; syncFocusCircle?: boolean } = {},
) {
  const existing = await prisma.user.findUnique({ where: { id: userId } });
  if (!existing) return { updated: false as const, user: null };

  const data: Record<string, unknown> = {};
  let changed = false;

  const cleanName = patch.englishName?.trim();
  if (cleanName && cleanName !== existing.englishName) {
    data.englishName = truncateChars(cleanName, 24);
    if (['开聊学员', '内测体验账号'].includes(existing.nickname)) {
      data.nickname = truncateChars(cleanName, 24);
      data.avatarInitial = Array.from(cleanName)[0]?.toUpperCase() ?? existing.avatarInitial;
    }
    changed = true;
  }

  if (patch.personaType && patch.personaType !== existing.personaType) {
    data.personaType = patch.personaType;
    changed = true;
    if (options.syncFocusCircle) {
      data.focusCircle = patch.focusCircle ?? PERSONA_TYPE_META[patch.personaType].defaultCircle;
    }
  } else if (options.syncFocusCircle && patch.focusCircle && patch.focusCircle !== existing.focusCircle) {
    data.focusCircle = patch.focusCircle;
    changed = true;
  }

  if (patch.interests && patch.interests.length > 0) {
    const prevList = existing.interests ?? [];
    const existingTags = new Set(normalizeInterestTags(prevList, prevList.length).map((tag) => tag.toLowerCase()));
    const newInterests = normalizeInterestTags(patch.interests, MAX_PROFILE_INTERESTS)
      .filter((tag) => !existingTags.has(tag.toLowerCase()))
      .slice(0, Math.max(0, MAX_PROFILE_INTERESTS - prevList.length));
    if (newInterests.length > 0) {
      data.interests = [...prevList, ...newInterests];
      changed = true;
    }
  }

  const cleanBio = patch.personaBio?.trim();
  if (cleanBio) {
    if (options.overwriteBio || !existing.personaBio) {
      data.personaBio = truncateChars(cleanBio, 160);
      changed = true;
    } else if (!existing.personaBio.includes(cleanBio)) {
      const combined = `${existing.personaBio}；${cleanBio}`;
      data.personaBio = truncateChars(combined, 160);
      changed = true;
    }
  }

  const cleanMem = patch.globalMemoryNote?.trim();
  if (cleanMem) {
    const nextMem = mergeGlobalMemory(cleanMem, existing.globalMemory);
    if (nextMem !== (existing.globalMemory ?? '')) {
      data.globalMemory = nextMem;
      changed = true;
    }
  }

  if (!changed) {
    return { updated: false as const, user: existing };
  }

  data.personaUpdatedAt = new Date();
  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data,
  });

  return { updated: true as const, user: updatedUser };
}

/** 构造 Eva 收到用户自我介绍后的自然中文确认说明 */
export function buildEvaPersonaSummaryZh(user: Pick<User, 'englishName' | 'personaType' | 'interests' | 'personaBio'>): string {
  const parts: string[] = [];
  if (user.englishName) parts.push(`称呼「${user.englishName}」`);
  if (user.personaType) parts.push(PERSONA_TYPE_META[user.personaType].shortLabel);
  if (user.interests?.length) parts.push(`兴趣：${user.interests.slice(0, 3).join(' / ')}`);
  if (user.personaBio) parts.push(truncateChars(user.personaBio, 26));
  return parts.join(' · ');
}
