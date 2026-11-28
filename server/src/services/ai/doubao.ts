import type { Accent, FocusCircle, FriendKind, InteractionMode, PersonaType, SpeakLevel } from '@prisma/client';
import { config } from '../../config.js';
import type { SceneBrief, StarterOption } from '../../lib/http.js';
import {
  buildSceneBriefPromptBlock,
  buildUserPersonaPromptBlock,
  extractPersonaPatchHeuristic,
  getDisplayCallName,
  hasPersonaDisclosureSignal,
  normalizeInterestTags,
  type PersonaPatch,
  type UserPersonaContext,
} from '../persona.js';

function isDoubaoLive(): boolean {
  return Boolean(config.volcArk.apiKey && config.volcArk.modelId);
}

type ChatTurn = { role: 'system' | 'user' | 'assistant'; content: string };

async function callDoubaoChat(messages: ChatTurn[], temperature = 0.65, maxTokens = 320): Promise<string> {
  const res = await fetch(`${config.volcArk.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.volcArk.apiKey}`,
    },
    body: JSON.stringify({
      model: config.volcArk.modelId,
      messages,
      temperature,
      max_tokens: maxTokens,
    }),
    signal: AbortSignal.timeout(18_000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Doubao API HTTP ${res.status}: ${body.slice(0, 160)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error('Doubao API returned empty content');
  }
  return content;
}

export function extractJsonObject<T>(raw: string): T | null {
  const stripped = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(stripped.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

export type HiddenTargetBrief = {
  chunkId: string;
  canonicalForm: string;
  zh: string;
  highlightInHint: boolean;
  hit: boolean;
};

export type FriendReplyResult = {
  en: string;
  zh: string;
  mode: 'live' | 'mock';
};

export type CantSayOption = {
  level: 1 | 2 | 3;
  label: string;
  stanceZh?: string;
  en: string;
  zh: string;
  chunkId?: string | null;
  targetPhrase?: string | null;
  highlightPhrase?: string | null;
  scaffoldEn?: string | null;
};

export type CantSayHintsResult = {
  mode: 'live' | 'mock';
  recommendedLevel: 1 | 2 | 3;
  options: CantSayOption[];
};

export type TranslateIntentOption = {
  label: string;
  en: string;
  zh: string;
};

export type TranslateIntentResult = {
  mode: 'live' | 'mock';
  chunk: { en: string; zh: string };
  options: TranslateIntentOption[];
};

export type InlineUpgrade = {
  phrase: string;
  nativeSentence: string;
  tipZh: string;
};

export type LinkingTip = {
  snippet: string;
  soundHint: string;
  explainZh: string;
};

/**
 * 渐进撤梯子：把完整参考句压缩为「起手词 + [核心词块] + ...」半句脚手架
 */
export function buildHalfScaffold(en: string, targetPhrase?: string | null): string | null {
  const clean = en.trim();
  if (!clean) return null;
  const endMark = /[?!]$/.test(clean) ? clean.slice(-1) : '';

  if (targetPhrase && targetPhrase.trim()) {
    const phrase = targetPhrase.trim();
    const idx = clean.toLowerCase().indexOf(phrase.toLowerCase());
    if (idx !== -1) {
      const matched = clean.slice(idx, idx + phrase.length);
      const rawPrefix = clean.slice(0, idx).trim();
      const clausePrefix = (rawPrefix.split(/[,;.!?]+/).pop() ?? rawPrefix).trim();
      const starterWords = clausePrefix.split(/\s+/).filter(Boolean).slice(0, 4).join(' ');
      if (starterWords) {
        return `${starterWords} + [${matched}] + ...${endMark}`;
      }
      return `[${matched}] + ...${endMark}`;
    }
  }

  const noPunct = clean.replace(/[?!.]+$/, '').trim();
  const words = noPunct.split(/\s+/).filter(Boolean);
  if (words.length <= 2) return null;
  const keep = words.length >= 6 ? 3 : 2;
  return `${words.slice(0, keep).join(' ')} ...${endMark}`;
}

const TIER_LABELS: Record<1 | 2 | 3, string> = {
  1: '简单保底',
  2: '含目标词块',
  3: '地道进阶',
};

const MOCK_REPLIES: Record<FocusCircle, Record<'normal' | 'short', Array<{ en: string; zh: string }>>> = {
  TRADE: {
    normal: [
      { en: 'We need to settle the shipping plan today. Can any part of the order leave before Friday?', zh: '今天得把发货方案定下来，有一部分能在周五前先发吗？' },
      { en: 'If we send only the urgent items first, how many boxes would that leave for Friday?', zh: '如果先发急用的货，周五还剩多少箱？' },
      { en: 'I can tell the warehouse today. Is the regular truck enough, or do we need another pickup?', zh: '我今天可以通知仓库。常规的车够用，还是得再安排一趟？' },
      { en: 'I’ll confirm the shipping plan with the warehouse today and send you the details as soon as they’re ready.', zh: '我今天跟仓库确认发货安排，细节一出来就发给你。' },
      { en: 'Thanks, I’ve got what I need for the warehouse. You’ll have the updated shipping plan today.', zh: '谢谢，仓库需要的信息齐了。今天你会收到更新后的发货安排。' },
    ],
    short: [
      { en: 'Can we send some of the order before Friday?', zh: '我们能在周五前先发一部分吗？' },
      { en: 'How many boxes can go first?', zh: '能先发多少箱？' },
      { en: 'Is one truck enough for the first load?', zh: '第一批货一辆车够吗？' },
      { en: 'I’ll confirm our plan with the warehouse today.', zh: '我今天跟仓库确认我们的发货安排。' },
      { en: 'Great, I’ll send you the shipping details today.', zh: '好，今天我把发货细节发给你。' },
    ],
  },
  LIFE: {
    normal: [
      { en: 'I can take a look tomorrow, but I only have one slot left. Would the afternoon work for you?', zh: '我明天可以上门看看，不过只剩一个时段了。下午你方便吗？' },
      { en: 'Before I bring my tools, could you tell me when the problem started and whether it happens every time?', zh: '我带工具过去前，能说一下问题是什么时候开始的、是不是每次都发生吗？' },
      { en: 'I can check it during the visit. Is it okay if I give you a price before fixing anything?', zh: '我上门时可以检查，动手修之前先给你报价，可以吗？' },
      { en: 'I’ll plan for tomorrow and text before I arrive. We’ll agree on the price before I start the repair.', zh: '我先按明天安排，出发前发消息。我们先确认价格，我再动手修。' },
      { en: 'That gives me what I need for the visit. I’ll message you the arrival time tomorrow.', zh: '上门需要的信息都齐了。我明天把到达时间发给你。' },
    ],
    short: [
      { en: 'Can I come by tomorrow afternoon and take a look?', zh: '我明天下午能上门看看吗？' },
      { en: 'When did the problem start?', zh: '这个问题什么时候开始的？' },
      { en: 'I can give you a price first. Does that work?', zh: '我可以先报价。这样行吗？' },
      { en: 'I’ll plan for tomorrow and text you before I arrive.', zh: '我先按明天安排，到之前发消息。' },
      { en: 'Thanks. I’ll message you with the time tomorrow.', zh: '谢谢，明天我把时间发给你。' },
    ],
  },
  SOCIAL: {
    normal: [
      { en: 'Haha I totally feel you on that. On busy weeks like this, what usually helps you recharge after work?', zh: '哈哈我太懂那种感觉了。像这种忙炸的周，你下班后一般靠什么回血？' },
      { en: 'That actually sounds super cozy. Have you watched any good shows or movies lately, or mostly scrolling?', zh: '听起来真惬意。你最近有看什么好剧或电影吗，还是主要刷手机？' },
      { en: 'Nice! I might check that out tonight. Any fun plans for this weekend, or just keeping it super chill?', zh: '不错呀！我今晚也去看看。这周末有什么好玩安排，还是准备彻底躺平？' },
      { en: 'Sounds like a solid plan to me. Hope you get some real downtime—catch up again soon!', zh: '听着是很稳的安排。希望你好好歇一歇，咱们过两天再接着聊！' },
      { en: 'Always fun catching up with you! Send me a quick voice note whenever something interesting pops up.', zh: '跟你聊天总是很开心！有好玩的事随时给我发语音。' },
    ],
    short: [
      { en: 'I totally feel you! How do you usually unwind after work?', zh: '我太懂了！你下班后一般怎么放松？' },
      { en: 'That sounds cozy. Watching any good shows lately?', zh: '听着好舒服。最近在追什么好剧吗？' },
      { en: 'Nice! Staying in this weekend, or heading out somewhere?', zh: '不错呀！这周末准备宅家还是出门逛？' },
      { en: 'Sounds like a great plan. Enjoy your weekend!', zh: '听着很棒的安排，周末愉快！' },
      { en: 'Always fun chatting! Let us catch up again soon.', zh: '聊得很开心，过两天再接着聊！' },
    ],
  },
};

function wordCount(text: string) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function containsHiddenTarget(text: string, targets: Array<Pick<HiddenTargetBrief, 'hit' | 'canonicalForm'>>) {
  const normalized = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return targets.some(({ hit, canonicalForm }) => {
    const term = canonicalForm.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    return !hit && term && ` ${normalized} `.includes(` ${term} `);
  });
}

function buildMockFriendReply(params: {
  circle: FocusCircle | null;
  shortReplies: boolean;
  round: number;
  hiddenTargets: HiddenTargetBrief[];
}): FriendReplyResult {
  const pool = MOCK_REPLIES[params.circle ?? 'TRADE'][params.shortReplies ? 'short' : 'normal'];
  const step = Math.min(pool.length, Math.max(1, params.round));
  const pick = pool[step - 1];
  if (!containsHiddenTarget(pick.en, params.hiddenTargets)) return { ...pick, mode: 'mock' };

  const alternatives = params.round >= 4
    ? [
        { en: 'Perfect, I’ll send you what we settled on today.', zh: '好，今天我把刚定下的安排发给你。' },
        { en: 'Deal. Expect a quick confirmation from me shortly.', zh: '就这么办，我一会儿发条消息确认。' },
      ]
    : [
        { en: 'What would work best for you here?', zh: '这件事怎么安排对你最方便？' },
        { en: 'Which option makes the most sense to you?', zh: '你觉得哪种办法最合适？' },
      ];
  const replies = params.shortReplies ? alternatives : [
    params.round >= 4
      ? { en: 'Thanks for working that out with me. I’ll send a quick message today to confirm the details.', zh: '谢谢一起把事情谈妥。我今天会发条消息确认细节。' }
      : { en: 'I can work with either option, so which one would make things simplest for you right now?', zh: '两种办法我都能配合。现在怎么安排对你最方便？' },
    ...alternatives,
  ];
  return { ...(replies.find((reply) => !containsHiddenTarget(reply.en, params.hiddenTargets)) ?? alternatives[1]), mode: 'mock' };
}

const MICRO_GOAL_STEPS = [
  'Bring up one concrete task or small disagreement that fits the current scene, such as a delivery date, a repair cost, or a room change. If the opener already raised one, respond to the learner and move that task forward. If the prior task is done, start a fresh one.',
  'Move the same task forward by asking for one missing detail or offering two concrete options.',
  'Resolve the remaining detail and steer toward an agreement on a time, amount, or plan.',
  'Close the task now. Give a clear confirmation sentence restating the agreed time, amount, or plan. If agreement is still pending, give your concrete proposal and ask only for a yes or no. Do not start a different task.',
];

const CASUAL_FLOW_STEPS = [
  'React warmly to what the learner said, add one relatable 5-word detail from your own life, and end with ONE easy, concrete follow-up hook (like a light A-or-B choice).',
  'Build on the learner\'s real answer with curiosity and keep it light and natural, ending with one specific low-pressure question.',
  'Share a brief matching reaction or playful opinion, then smoothly invite one more concrete detail from the learner.',
  'Wrap up the current mini-topic warmly and effortlessly, leaving the door open to chat again soon (no forced business task or same-city offline meetup).',
];

/**
 * 火山方舟 · 豆包轻量高速模型：生成好友英文语音回复 + 中文译文
 * 严格遵守 PRD 6.3：15~25 词（降速模式 <15 词），绝不自己说出未命中的隐藏考纲原词。
 */
export async function generateFriendReply(params: {
  friend: {
    name: string;
    roleLabel: string;
    accent: Accent;
    circle: FocusCircle | null;
    interactionMode?: InteractionMode;
    systemPrompt: string;
  };
  history: Array<{ sender: 'USER' | 'FRIEND'; textEn: string }>;
  userMessage: string;
  round: number;
  shortReplies: boolean;
  hiddenTargets: HiddenTargetBrief[];
  userHits: string[];
  memorySummary?: string | null;
  userPersona?: UserPersonaContext | null;
  sceneBrief?: SceneBrief | null;
  allowCuriosityNudge?: boolean;
}): Promise<FriendReplyResult> {
  const mode: InteractionMode = params.friend.interactionMode ?? (params.friend.circle === 'SOCIAL' ? 'CASUAL' : 'SCENARIO');
  const mock = () =>
    buildMockFriendReply({
      ...params,
      circle: mode === 'CASUAL' ? 'SOCIAL' : params.friend.circle,
    });
  if (!isDoubaoLive()) return mock();

  const unhitTargets = params.hiddenTargets.filter((t) => !t.hit);
  const lengthRule = params.shortReplies
    ? 'Keep your English reply under 15 words, using simple everyday words and short clauses.'
    : 'Keep your English reply strictly between 15 and 25 words in natural spoken English.';

  const flowSteps = mode === 'CASUAL' ? CASUAL_FLOW_STEPS : MICRO_GOAL_STEPS;
  const personaBlock = buildUserPersonaPromptBlock(params.userPersona, {
    mode,
    allowCuriosityNudge: mode === 'CASUAL' && Boolean(params.allowCuriosityNudge),
  });
  const sceneBlock = buildSceneBriefPromptBlock(params.sceneBrief);

  const directorInstruction = [
    params.friend.systemPrompt,
    personaBlock,
    sceneBlock,
    params.memorySummary ? `Long-term memory with this friend: ${params.memorySummary}` : '',
    lengthRule,
    `Round ${params.round} of a 3–5 round exchange. ${flowSteps[Math.min(4, Math.max(1, params.round)) - 1]}`,
    unhitTargets.length
      ? `Hidden syllabus targets the learner should practice next: ${unhitTargets
          .map((t) => `"${t.canonicalForm}" (${t.zh})`)
          .join(', ')}. CRITICAL: NEVER say these target phrases yourself. Ask a natural question or create a concrete situation inviting the learner to say them.`
      : '',
    'Return ONLY valid JSON: {"en":"<your English reply>","zh":"<natural Chinese translation>"}',
  ]
    .filter(Boolean)
    .join('\n');

  const messages: ChatTurn[] = [{ role: 'system', content: directorInstruction }];
  for (const h of params.history.slice(-8)) {
    messages.push({
      role: h.sender === 'USER' ? 'user' : 'assistant',
      content: h.textEn,
    });
  }
  messages.push({ role: 'user', content: params.userMessage });

  try {
    const raw = await callDoubaoChat(messages, 0.7, 220);
    const parsed = extractJsonObject<{ en?: string; zh?: string }>(raw);
    if (parsed?.en && parsed?.zh && !containsHiddenTarget(parsed.en, unhitTargets)) {
      const length = wordCount(parsed.en);
      if (params.shortReplies ? length > 0 && length < 15 : length >= 15 && length <= 25) {
        return { en: parsed.en.trim(), zh: parsed.zh.trim(), mode: 'live' };
      }
    }
    return mock();
  } catch (err) {
    console.warn('[doubao.generateFriendReply] 调用豆包失败，已平滑降级为本地模拟:', (err as Error).message);
    return mock();
  }
}

/**
 * 生成「不会说」3 档梯度提示（PRD 6.4 & 6.2 撤梯子）：
 * - 1 档：8~12 词简单保底
 * - 2 档：含目标短语（依据 fadingStage 控制是否高亮）
 * - 3 档：i+1 地道进阶
 */
export async function generateCantSayHints(params: {
  friend: {
    name: string;
    roleLabel: string;
    circle: FocusCircle | null;
    interactionMode?: InteractionMode;
    starterOptions: StarterOption[];
  };
  lastFriendMessage: string;
  target: {
    chunkId: string;
    canonicalForm: string;
    zh: string;
    exampleEn: string | null;
    highlightInHint: boolean;
  } | null;
  speakLevel: SpeakLevel | null;
  userPersona?: UserPersonaContext | null;
  sceneBrief?: SceneBrief | null;
}): Promise<CantSayHintsResult> {
  const recommendedLevel: 1 | 2 | 3 =
    params.speakLevel === 'ZERO' ? 1 : params.speakLevel === 'STIFF' ? 3 : 2;

  const fallbackFromSeed = (): CantSayHintsResult => {
    const opts = params.friend.starterOptions;
    const opt1 = opts.find((o) => o.level === 1);
    const opt2 = opts.find((o) => o.level === 2);
    const opt3 = opts.find((o) => o.level === 3);

    const targetPhrase = params.target?.canonicalForm ?? opt2?.chunk ?? null;
    const highlightPhrase =
      params.target && !params.target.highlightInHint ? null : targetPhrase;

    let tier2EnRaw = opt2?.en ?? '';
    let tier2Zh = opt2?.zh ?? '';
    if (params.target) {
      const targetLower = params.target.canonicalForm.toLowerCase();
      if (!tier2EnRaw.toLowerCase().includes(targetLower)) {
        tier2EnRaw =
          params.target.exampleEn ??
          `Sorry about the wait, let us ${params.target.canonicalForm} and confirm today.`;
        tier2Zh = `抱歉久等了，我们用「${params.target.zh}」来同步确认一下。`;
      }
    }

    const tier1En = opt1?.en ?? 'Sorry, I need two more days. Is that okay?';
    const tier2En = tier2EnRaw || 'Could we push back the schedule by three days?';
    const tier3En = opt3?.en ?? 'To stay on the same page, I will keep you posted with daily updates.';

    const result: CantSayOption[] = [
      {
        level: 1,
        label: TIER_LABELS[1],
        stanceZh: opt1?.stanceZh ?? '直接简洁回应',
        en: tier1En,
        zh: opt1?.zh ?? '抱歉，我还需要两天时间，这样可以吗？',
        chunkId: null,
        targetPhrase: null,
        highlightPhrase: null,
        scaffoldEn: buildHalfScaffold(tier1En, null),
      },
      {
        level: 2,
        label: TIER_LABELS[2],
        stanceZh: opt2?.stanceZh ?? '自然带入目标表达',
        en: tier2En,
        zh: tier2Zh || '我们能把排期顺延三天吗？',
        chunkId: params.target?.chunkId ?? opt2?.chunkId ?? null,
        targetPhrase,
        highlightPhrase,
        scaffoldEn: buildHalfScaffold(tier2En, targetPhrase),
      },
      {
        level: 3,
        label: TIER_LABELS[3],
        stanceZh: opt3?.stanceZh ?? '顺势延伸交流',
        en: tier3En,
        zh: opt3?.zh ?? '为了保持信息对齐，我每天都会向你同步最新进展。',
        chunkId: opt3?.chunkId ?? null,
        targetPhrase: opt3?.chunk ?? null,
        highlightPhrase: opt3?.chunk ?? null,
        scaffoldEn: buildHalfScaffold(tier3En, opt3?.chunk ?? null),
      },
    ];

    return { mode: 'mock', recommendedLevel, options: result };
  };

  if (!isDoubaoLive()) {
    return fallbackFromSeed();
  }

  try {
    const mode: InteractionMode = params.friend.interactionMode ?? (params.friend.circle === 'SOCIAL' ? 'CASUAL' : 'SCENARIO');
    const personaBlock = buildUserPersonaPromptBlock(params.userPersona, { mode });
    const sceneBlock = buildSceneBriefPromptBlock(params.sceneBrief);

    const prompt = [
      `You are helping a Chinese adult learner reply to ${params.friend.name} (${params.friend.roleLabel}).`,
      personaBlock,
      sceneBlock,
      `Latest message from ${params.friend.name}: "${params.lastFriendMessage}"`,
      params.target
        ? `Target phrase for Level 2: "${params.target.canonicalForm}" (${params.target.zh}). Level 2 MUST contain this phrase naturally.`
        : 'Level 2 should contain one practical everyday English phrase.',
      'Generate 3 natural spoken reply options with DISTINCT, practical stances/angles so the learner can pick the attitude they actually want to express:',
      '- level 1: 8~12 simple English words (safe fallback)',
      '- level 2: includes the target phrase naturally',
      '- level 3: i+1 idiomatic native-like expression (12~20 words)',
      'Each option MUST also include "stanceZh": a crisp 3~6 Chinese character intent/attitude tag (e.g. "轻松答应", "协商顺延", "礼貌婉拒", "顺嘴反问", "提议折中").',
      'Return ONLY JSON: {"options":[{"level":1,"stanceZh":"...","en":"...","zh":"..."},{"level":2,"stanceZh":"...","en":"...","zh":"..."},{"level":3,"stanceZh":"...","en":"...","zh":"..."}]}',
    ]
      .filter(Boolean)
      .join('\n');

    const raw = await callDoubaoChat([{ role: 'user', content: prompt }], 0.6, 400);
    const parsed = extractJsonObject<{
      options?: Array<{ level?: number; stanceZh?: string; en?: string; zh?: string }>;
    }>(raw);

    if (!parsed?.options || parsed.options.length < 3) {
      return fallbackFromSeed();
    }

    const seedOptions = fallbackFromSeed().options;
    const mapped: CantSayOption[] = ([1, 2, 3] as const).map((lvl) => {
      const found = parsed.options?.find((o) => Number(o.level) === lvl);
      const seedFallback = seedOptions[lvl - 1];
      const en = found?.en?.trim() || seedFallback.en;
      const zh = found?.zh?.trim() || seedFallback.zh;
      const stanceZh = found?.stanceZh?.trim() || seedFallback.stanceZh;
      if (lvl === 2) {
        const targetPhrase = params.target?.canonicalForm ?? seedFallback.targetPhrase ?? null;
        const highlightPhrase =
          params.target && !params.target.highlightInHint ? null : targetPhrase;
        return {
          level: 2,
          label: TIER_LABELS[2],
          stanceZh,
          en,
          zh,
          chunkId: params.target?.chunkId ?? seedFallback.chunkId ?? null,
          targetPhrase,
          highlightPhrase,
          scaffoldEn: buildHalfScaffold(en, targetPhrase),
        };
      }
      return {
        level: lvl,
        label: TIER_LABELS[lvl],
        stanceZh,
        en,
        zh,
        chunkId: null,
        targetPhrase: null,
        highlightPhrase: null,
        scaffoldEn: buildHalfScaffold(en, lvl === 3 ? seedFallback.targetPhrase : null),
      };
    });

    return { mode: 'live', recommendedLevel, options: mapped };
  } catch (err) {
    console.warn('[doubao.generateCantSayHints] 调用豆包失败，已平滑降级为本地模拟:', (err as Error).message);
    return fallbackFromSeed();
  }
}

const SEMANTIC_FALLBACK_PATTERNS: Record<string, RegExp> = {
  'push back the schedule': /\b(delay|postpone|move back|reschedule|later date|few days late)\b/i,
  'cover the extra freight': /\b(pay|bear|absorb).{0,20}\b(shipping|freight|air|cost|fee)\b/i,
  'keep you posted': /\b(update you|let you know|keep you updated|tell you soon)\b/i,
  'sort it out': /\b(fix it|handle it|solve it|take care of|deal with)\b/i,
  'cut it close': /\b(tight schedule|very tight|almost late|no time left|rush)\b/i,
  'on the same page': /\b(agree|align|aligned|understand each other|same understanding)\b/i,
  'split the cost': /\b(share the cost|half and half|split the bill|pay half|go dutch)\b/i,
  'catch up': /\b(talk soon|chat soon|meet and talk|hear how you are)\b/i,
};

/**
 * PRD 6.4 第二级命中检测：轻量模型异步语义等价兜底
 * 当用户意思表达对了但没说出目标原词时触发，交由 Eva 后续温和给出地道替换。
 */
export async function checkSemanticEquivalence(params: {
  userText: string;
  unhitTargets: Array<{ chunkId: string; canonicalForm: string; zh: string }>;
}): Promise<Array<{ chunkId: string; canonicalForm: string; matchedText: string; mode: 'live' | 'mock' }>> {
  if (!params.unhitTargets.length || !params.userText.trim()) return [];

  if (!isDoubaoLive()) {
    const matches: Array<{ chunkId: string; canonicalForm: string; matchedText: string; mode: 'mock' }> = [];
    for (const t of params.unhitTargets) {
      const pattern = SEMANTIC_FALLBACK_PATTERNS[t.canonicalForm.toLowerCase()];
      if (pattern) {
        const m = params.userText.match(pattern);
        if (m) {
          matches.push({
            chunkId: t.chunkId,
            canonicalForm: t.canonicalForm,
            matchedText: m[0],
            mode: 'mock',
          });
        }
      }
    }
    return matches;
  }

  try {
    const prompt = [
      `Learner reply: "${params.userText}"`,
      `Target English chunks: ${params.unhitTargets.map((t) => `${t.chunkId}="${t.canonicalForm}" (${t.zh})`).join('; ')}`,
      'Which targets did the learner express semantically in other words (without saying the exact chunk)?',
      'Return ONLY JSON: {"matchedChunkIds":["..."]}',
    ].join('\n');

    const raw = await callDoubaoChat([{ role: 'user', content: prompt }], 0.1, 120);
    const parsed = extractJsonObject<{ matchedChunkIds?: string[] }>(raw);
    const ids = new Set(parsed?.matchedChunkIds ?? []);
    return params.unhitTargets
      .filter((t) => ids.has(t.chunkId))
      .map((t) => ({
        chunkId: t.chunkId,
        canonicalForm: t.canonicalForm,
        matchedText: params.userText.slice(0, 60),
        mode: 'live' as const,
      }));
  } catch {
    return [];
  }
}

/** Eva · 英语老师随时答疑 + 顺手建档确认（中英自然切换、冷静克制、不打分、不催债） */
export async function generateEvaAnswer(params: {
  question: string;
  history: Array<{ sender: 'USER' | 'EVA'; textEn: string }>;
  systemPrompt: string;
  userPersona?: UserPersonaContext | null;
  personaSavedSummary?: string | null;
}): Promise<{ text: string; mode: 'live' | 'mock' }> {
  const callName = getDisplayCallName(params.userPersona);
  if (!isDoubaoLive()) {
    if (params.personaSavedSummary) {
      const greeting = callName ? `记下啦，${callName}！` : '记下啦！';
      return {
        mode: 'mock',
        text: `${greeting}已帮你更新口语资料卡（${params.personaSavedSummary}）。后面安排好友来信和日常话题都会贴着你的节奏来，想练特定场景也随时去「人脉」点开情景演练。随时想改直接告诉我或在「我」里调就行。`,
      };
    }
    const q = params.question.toLowerCase();
    if (q.includes('push back') || q.includes('delay') || q.includes('推迟')) {
      return {
        mode: 'mock',
        text: '在沟通里，“推迟排期/改时间”最自然的地道词块是 **push back the schedule**（如 *Could we push back the schedule by a couple of days?*），比单纯用 delay 更缓和、更有协商感。',
      };
    }
    if (q.includes('keep') && q.includes('posted')) {
      return {
        mode: 'mock',
        text: '**keep you posted** 的意思是“随时向你同步最新进展”，日常和工作里都能用。例如：*I will check and keep you posted.* 比 *tell you later* 更地道。',
      };
    }
    if (q.includes('sort') || q.includes('搞定')) {
      return {
        mode: 'mock',
        text: '日常和工作里说“我来搞定/处理好”，直接用 **I will sort it out** 就非常地道，英美通用，语气干脆又让人放心。',
      };
    }
    return {
      mode: 'mock',
      text: `${callName ? `${callName}，` : ''}这个表达先用短句说重点就行。如果你想让我帮你换成母语者常说的地道表达，直接把你想说的中文发给我，我给你 1 句现成替换。`,
    };
  }

  try {
    const personaBlock = buildUserPersonaPromptBlock(params.userPersona, { mode: 'EVA' });
    const savedInstruction = params.personaSavedSummary
      ? `IMPORTANT: The system just saved the learner's profile card update (${params.personaSavedSummary}). Confirm warmly in 1 concise Chinese sentence that you remembered it and will tailor upcoming friends & topics accordingly (and remind them they can edit it anytime in 「我」 or by telling you). If they also asked an English question, answer it briefly too.`
      : '';
    const messages: ChatTurn[] = [
      {
        role: 'system',
        content: [
          params.systemPrompt,
          personaBlock,
          savedInstruction,
          'Reply concisely in natural Chinese mixed with short English examples matching the learner\'s background (under 120 Chinese characters).',
        ]
          .filter(Boolean)
          .join('\n'),
      },
      ...params.history.slice(-6).map((h) => ({
        role: (h.sender === 'USER' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: h.textEn,
      })),
      { role: 'user', content: params.question },
    ];
    const reply = await callDoubaoChat(messages, 0.5, 260);
    return { text: reply, mode: 'live' };
  } catch (err) {
    console.warn('[doubao.generateEvaAnswer] 调用豆包失败，已平滑降级为本地模拟:', (err as Error).message);
    if (params.personaSavedSummary) {
      return {
        mode: 'mock',
        text: `记下啦${callName ? `，${callName}` : ''}！已帮你更新资料卡（${params.personaSavedSummary}），后面好友和话题都会按这个方向来配，随时可在「我」里调整。`,
      };
    }
    return {
      mode: 'mock',
      text: '这个地方用短句直接表达就可以：先说结论，再补一句时间或下一步行动。如果卡壳，在好友对话里点「不会说」能直接看 3 档地道表达。',
    };
  }
}

/**
 * 静默从 Eva 中文聊天或好友英文聊天中提取用户真实资料卡字段（绝不编造未提及信息）
 */
export async function extractPersonaPatchWithAI(params: {
  text: string;
  source: 'EVA' | 'FRIEND';
  currentPersona: UserPersonaContext;
}): Promise<PersonaPatch | null> {
  const heuristic = extractPersonaPatchHeuristic(params.text);
  if (!isDoubaoLive() || !hasPersonaDisclosureSignal(params.text, params.source)) {
    return heuristic;
  }

  try {
    const prompt = [
      `Extract ONLY factual personal profile details explicitly stated by the learner in this ${params.source === 'EVA' ? 'Chinese/mixed message to their tutor Eva' : 'English chat reply to a friend'}.`,
      `Learner message: "${params.text.trim()}"`,
      `Current profile: englishName=${params.currentPersona.englishName ?? 'null'}, personaType=${params.currentPersona.personaType ?? 'null'}, interests=${JSON.stringify(params.currentPersona.interests)}, personaBio=${params.currentPersona.personaBio ?? 'null'}`,
      'Rules:',
      '- NEVER guess or invent facts not explicitly said by the learner. Ignore fictional roleplay details (like pretending to ship containers or fix a London heater).',
      '- "englishName": string or null (preferred English name or short nickname the learner asks to be called).',
      '- "personaType": one of "DAILY_DOMESTIC" (normal life in China wanting everyday spoken English), "GENERAL_WORK" (office/tech/design/general workplace), "TRADE_GLOBAL" (foreign trade/cross-border export), "ABROAD_PREP" (travel/study/moving abroad), or null if unclear.',
      '- "interests": array of concise Chinese tags (e.g. ["咖啡奶茶","旅行","追剧电影","运动健身","美食","AI科技","音乐播客","读书","养宠","摄影穿搭"]) ONLY for hobbies explicitly mentioned.',
      '- "personaBio": concise Chinese summary <= 40 chars of their real job/city/goal if mentioned, else null.',
      '- "globalMemoryNote": ONE short factual Chinese note <= 30 chars worth remembering across friends (e.g. "在成都做设计，下个月想去日本"), else null.',
      'If the message reveals NO real personal info, return {"hasUpdate":false}.',
      'Return ONLY valid JSON: {"hasUpdate":true,"englishName":null,"personaType":null,"interests":[],"personaBio":null,"globalMemoryNote":null}',
    ].join('\n');

    const raw = await callDoubaoChat([{ role: 'user', content: prompt }], 0.1, 220);
    const parsed = extractJsonObject<{
      hasUpdate?: boolean;
      englishName?: string | null;
      personaType?: string | null;
      interests?: string[];
      personaBio?: string | null;
      globalMemoryNote?: string | null;
    }>(raw);

    if (!parsed || parsed.hasUpdate === false) {
      return heuristic;
    }

    const validTypes = new Set<PersonaType>(['DAILY_DOMESTIC', 'GENERAL_WORK', 'TRADE_GLOBAL', 'ABROAD_PREP']);
    const aiType = parsed.personaType && validTypes.has(parsed.personaType as PersonaType)
      ? (parsed.personaType as PersonaType)
      : undefined;

    const mergedInterests = normalizeInterestTags([
      ...(heuristic?.interests ?? []),
      ...(Array.isArray(parsed.interests) ? parsed.interests.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : []),
    ], 6);

    const result: PersonaPatch = {
      englishName: parsed.englishName?.trim() || heuristic?.englishName || undefined,
      personaType: aiType ?? heuristic?.personaType ?? undefined,
      interests: mergedInterests.length > 0 ? mergedInterests : undefined,
      personaBio: parsed.personaBio?.trim() || heuristic?.personaBio || undefined,
      globalMemoryNote: parsed.globalMemoryNote?.trim() || heuristic?.globalMemoryNote || undefined,
      focusCircle: heuristic?.focusCircle,
    };

    const hasAny = Boolean(
      result.englishName ||
      result.personaType ||
      (result.interests && result.interests.length > 0) ||
      result.personaBio ||
      result.globalMemoryNote,
    );
    return hasAny ? result : null;
  } catch {
    return heuristic;
  }
}

export type ProactiveOutreachTrigger =
  | 'CHAT_MOMENTUM'
  | 'STUDY_WARM'
  | 'DIRECTOR_REVIEW'
  | 'TEMP_EVENT'
  | 'APP_OPEN';

const OUTREACH_GOALS: Record<FocusCircle, { en: string; zh: string }> = {
  TRADE: { en: 'Can any of the order go out before Friday? The warehouse needs a date.', zh: '有一部分货能在周五前先发吗？仓库要确认日期。' },
  LIFE: { en: 'I can take a look tomorrow afternoon. What time would work for you?', zh: '我明天下午可以上门看看。你几点方便？' },
  SOCIAL: { en: 'Just grabbed my morning coffee over here! How is your week treating you—pretty chill or super packed?', zh: '我这边刚买完早咖！你这周过得怎么样——挺轻松的还是排得满满当当？' },
};

export type ProactiveOutreachResult = FriendReplyResult & {
  topicFocusZh?: string;
  talkAnglesZh?: string[];
};

/**
 * 生成贴合好友人设、城市时区、用户资料卡与前情设定的自然主动来信
 */
export async function generateProactiveOutreach(params: {
  friend: {
    id: string;
    kind: FriendKind;
    name: string;
    roleLabel: string;
    circle: FocusCircle | null;
    interactionMode?: InteractionMode;
    accent: Accent;
    personality: string;
    topics: string[];
    city: string | null;
    openerEn: string;
    openerZh: string;
    systemPrompt: string;
  };
  trigger: ProactiveOutreachTrigger;
  isNewFriend: boolean;
  referrerFriendName?: string | null;
  recentTopicSummary?: string | null;
  targetChunk?: { canonicalForm: string; zh: string } | null;
  localTimeLabel?: string | null;
  crossFriend?: { name: string; memory: string };
  userPersona?: UserPersonaContext | null;
  sceneBrief?: SceneBrief | null;
}): Promise<ProactiveOutreachResult> {
  const mode: InteractionMode = params.friend.interactionMode ?? (params.friend.circle === 'SOCIAL' ? 'CASUAL' : 'SCENARIO');
  const circle: FocusCircle = mode === 'CASUAL' ? 'SOCIAL' : (params.friend.circle ?? 'TRADE');
  const callName = getDisplayCallName(params.userPersona);

  const hiddenTargets = params.targetChunk ? [{ ...params.targetChunk, hit: false }] : [];
  const buildMockOutreach = (): FriendReplyResult => {
    const contact = params.crossFriend;
    const goal = OUTREACH_GOALS[circle];
    const openerLength = wordCount(params.friend.openerEn);
    const opener = params.isNewFriend && openerLength >= 12 && openerLength <= 26
      ? { en: params.friend.openerEn, zh: params.friend.openerZh }
      : goal;
    const body = containsHiddenTarget(opener.en, hiddenTargets) ? goal : opener;
    const safeBody = containsHiddenTarget(body.en, hiddenTargets)
      ? mode === 'CASUAL'
        ? { en: 'Hey! Just taking a quick break over here. How has your week been so far?', zh: '嘿！我这边刚好歇一会儿。你这周目前过得怎么样？' }
        : { en: 'I need to settle the details today. What would work best for you?', zh: '我今天得把细节定下来。你觉得怎么安排合适？' }
      : body;
    const referrer = contact?.name ?? (params.isNewFriend ? params.referrerFriendName : null);
    if (!referrer) {
      if (callName && mode === 'CASUAL' && !safeBody.en.toLowerCase().includes(callName.toLowerCase())) {
        return {
          en: `Hey ${callName}! ${safeBody.en}`,
          zh: `嘿 ${callName}！${safeBody.zh}`,
          mode: 'mock',
        };
      }
      return { ...safeBody, mode: 'mock' };
    }

    const memory = contact?.memory.trim() ?? '';
    const englishMemory = /^[\x20-\x7E’]+$/.test(memory) && memory.split(/\s+/).length <= 7 ? memory : '';
    const detailPrefix = `${referrer} mentioned this: ${englishMemory.replace(/[.!?]+$/, '')}.`;
    const enPrefix = englishMemory && wordCount(detailPrefix) + wordCount(safeBody.en) <= 24
      ? detailPrefix
      : `${referrer} mentioned you.`;
    const scene = wordCount(enPrefix) + wordCount(safeBody.en) <= 24 ? safeBody : goal;
    const zhPrefix = memory ? `${referrer} 跟我提过你最近的事：${memory.replace(/[。！？]+$/, '')}。` : `${referrer} 跟我提起过你。`;
    const echoed = { en: `${enPrefix} ${scene.en}`, zh: `${zhPrefix}${scene.zh}` };
    return { ...(containsHiddenTarget(echoed.en, hiddenTargets) ? safeBody : echoed), mode: 'mock' };
  };

  if (!isDoubaoLive()) {
    return buildMockOutreach();
  }

  try {
    const personaBlock = buildUserPersonaPromptBlock(params.userPersona, {
      mode,
      allowCuriosityNudge: mode === 'CASUAL',
    });
    const sceneBlock = buildSceneBriefPromptBlock(params.sceneBrief);

    const contextLines = [
      params.friend.systemPrompt,
      personaBlock,
      sceneBlock,
      params.friend.city && params.localTimeLabel
        ? `Your current local time in ${params.friend.city}: ${params.localTimeLabel}.`
        : '',
      params.isNewFriend
        ? `You are messaging the learner for the first time as ${params.friend.name} (${params.friend.roleLabel}). Introduce yourself naturally in half a clause so it does not feel abrupt.`
        : 'You are sending a natural follow-up message to an existing chat partner.',
      params.referrerFriendName && params.isNewFriend
        ? `Mention naturally that ${params.referrerFriendName} mentioned the learner.`
        : '',
      params.recentTopicSummary ? `Recent shared context: ${params.recentTopicSummary}.` : '',
      params.crossFriend
        ? `Naturally mention one detail ${params.crossFriend.name} shared: ${params.crossFriend.memory}. Use it as warm context without inventing facts about the learner.`
        : '',
      mode === 'CASUAL'
        ? 'Share ONE brief relatable detail from your day and ask ONE light, concrete, low-friction question (e.g. a fun A-or-B choice) grounded in the learner\'s profile/interests. NEVER pretend to meet offline in 10 minutes or invent local errands.'
        : `Round 1 of a 3–5 round scenario. ${MICRO_GOAL_STEPS[0]} Ask about a specific detail matching the Shared Scene Brief.`,
      params.targetChunk
        ? `Hidden practice target: "${params.targetChunk.canonicalForm}" (${params.targetChunk.zh}). CRITICAL: NEVER say this target phrase verbatim; create a natural prompt that invites the learner to use it.`
        : '',
      'Write ONE natural 12~24 word spoken-English chat message (not a system notification).',
      'Also provide Chinese topic framing for the floating context card at the top of the chat (so the learner knows what to talk about without spoiling your exact line verbatim):',
      '- "topicZh": 1 crisp Chinese sentence (16~38 chars) describing the topic/situation you just opened up.',
      '- "anglesZh": 3 concrete, natural Chinese reply ideas (each 6~15 chars) the learner could talk about.',
      'Return ONLY JSON: {"en":"...","zh":"...","topicZh":"...","anglesZh":["...","...","..."]}',
    ]
      .filter(Boolean)
      .join('\n');

    const raw = await callDoubaoChat([{ role: 'user', content: contextLines }], 0.75, 340);
    const parsed = extractJsonObject<{
      en?: string;
      zh?: string;
      topicZh?: string;
      anglesZh?: unknown;
    }>(raw);
    if (parsed?.en && parsed?.zh && wordCount(parsed.en) >= 10 && wordCount(parsed.en) <= 26 &&
      !containsHiddenTarget(parsed.en, hiddenTargets)) {
      const topicFocusZh =
        typeof parsed.topicZh === 'string' && parsed.topicZh.trim().length >= 6
          ? parsed.topicZh.trim()
          : undefined;
      const talkAnglesZh = Array.isArray(parsed.anglesZh)
        ? parsed.anglesZh
            .filter((v): v is string => typeof v === 'string' && v.trim().length >= 3)
            .map((v) => v.trim())
            .slice(0, 3)
        : undefined;
      return {
        en: parsed.en.trim(),
        zh: parsed.zh.trim(),
        mode: 'live',
        ...(topicFocusZh ? { topicFocusZh } : {}),
        ...(talkAnglesZh && talkAnglesZh.length >= 2 ? { talkAnglesZh } : {}),
      };
    }
    return buildMockOutreach();
  } catch (err) {
    console.warn('[doubao.generateProactiveOutreach] 调用豆包失败，已平滑降级:', (err as Error).message);
    return buildMockOutreach();
  }
}

const DOUBLE_TEXT_FOLLOWUPS: Record<FocusCircle, Array<{ en: string; zh: string }>> = {
  TRADE: [
    { en: 'No rush—reply whenever you wrap up on your end.', zh: '不急，你那边忙完再回我就行。' },
    { en: 'Oh, and a voice note is totally fine if you are on the move.', zh: '对了，如果正在忙直接发语音也完全没问题。' },
    { en: 'Appreciate you staying on top of this!', zh: '感谢你一直紧盯着这事！' },
  ],
  LIFE: [
    { en: 'No hurry at all, just let me know whenever you get a sec.', zh: '一点不急，你方便的时候告诉我一声就行。' },
    { en: 'Hope your day is going smoothly over there!', zh: '希望你今天那边一切顺利！' },
  ],
  SOCIAL: [
    { en: 'No rush haha, send me a voice note whenever you are free!', zh: '不急哈哈，有空发段语音给我！' },
    { en: 'Anyway, hope you are having a good one today!', zh: '总之祝你今天心情愉快！' },
  ],
};

/** 模拟真人聊天时偶尔补发的一句极短文本追问/收尾（打破一问一答机械感） */
export function pickNaturalFollowupText(
  circle: FocusCircle | null,
  round: number,
): { en: string; zh: string } | null {
  if (round < 2 || Math.random() > 0.3) return null;
  const pool = DOUBLE_TEXT_FOLLOWUPS[circle ?? 'TRADE'];
  return pool[Math.floor(Math.random() * pool.length)] ?? null;
}

function buildMockTranslateIntent(params: {
  intentZh: string;
  circle: FocusCircle | null;
  interactionMode?: InteractionMode;
  personaType?: PersonaType | null;
  activeTarget?: { canonicalForm: string; zh: string } | null;
}): TranslateIntentResult {
  const q = params.intentZh.trim();
  const has = (re: RegExp) => re.test(q);
  const isTradeScenario =
    params.personaType === 'TRADE_GLOBAL' ||
    (params.circle === 'TRADE' && params.interactionMode === 'SCENARIO' && params.personaType !== 'DAILY_DOMESTIC' && params.personaType !== 'GENERAL_WORK');

  if (has(/推迟|延后|延期|晚几天|改期|交期|排期/)) {
    return {
      mode: 'mock',
      chunk: { en: 'push back the schedule', zh: '把排期/时间往后推' },
      options: [
        {
          label: '直接自然',
          en: isTradeScenario
            ? 'Could we push back the schedule by two or three days?'
            : 'Could we push this back by a couple of days?',
          zh: '我们能把时间往后推两三天吗？',
        },
        {
          label: '更委婉地道',
          en: 'Would it work on your end if we push back the schedule slightly?',
          zh: '如果把安排稍微顺延一点，你那边方便吗？',
        },
      ],
    };
  }
  if (has(/运费|空运|差价|费用|加钱|承担|分摊|平摊|报销|AA/i)) {
    const split = has(/分摊|平摊|一人一半|AA/i) || !isTradeScenario;
    return {
      mode: 'mock',
      chunk: split
        ? { en: 'split the cost', zh: '分摊费用' }
        : { en: 'cover the extra freight', zh: '承担额外运费' },
      options: split
        ? [
            {
              label: '直接自然',
              en: 'How about we split the cost down the middle?',
              zh: '我们把这笔费用平摊怎么样？',
            },
            {
              label: '更委婉地道',
              en: 'Would you be open to splitting the extra cost between us?',
              zh: '你愿意我们两边一起分摊这笔额外费用吗？',
            },
          ]
        : [
            {
              label: '直接自然',
              en: 'We can cover the extra freight to keep things on track.',
              zh: '我们可以承担额外运费，保证按进度走。',
            },
            {
              label: '更委婉地道',
              en: 'Could we discuss who will cover the extra freight on this batch?',
              zh: '我们能沟通一下这批货的额外运费由谁承担吗？',
            },
          ],
    };
  }
  if (has(/通知|同步|更新|进展|告诉|晚点回|确认一下|查一下/)) {
    return {
      mode: 'mock',
      chunk: { en: 'keep you posted', zh: '随时向你同步进展' },
      options: [
        {
          label: '直接自然',
          en: 'Let me check right now and keep you posted today.',
          zh: '我马上去核实，今天随时给你同步最新进展。',
        },
        {
          label: '更委婉地道',
          en: 'I am waiting on a quick update and will keep you posted as soon as I hear back.',
          zh: '我正在等一个消息，一有回复马上同步给你。',
        },
      ],
    };
  }
  if (has(/搞定|解决|处理|修|安排妥|弄好/)) {
    return {
      mode: 'mock',
      chunk: { en: 'sort it out', zh: '把事情处理妥当/搞定' },
      options: [
        {
          label: '直接自然',
          en: 'No worries, I will sort it out on my end today.',
          zh: '别担心，我今天就在我这边把这事处理好。',
        },
        {
          label: '更委婉地道',
          en: 'Let me look into it and sort it out for you right away.',
          zh: '我来查一下，马上帮你把这件事解决掉。',
        },
      ],
    };
  }
  if (has(/见面|喝咖啡|吃饭|聚|周末|叙旧|聊聊/)) {
    return {
      mode: 'mock',
      chunk: { en: 'catch up', zh: '碰面聊聊/叙叙旧' },
      options: [
        {
          label: '直接自然',
          en: 'Let us catch up over coffee sometime this weekend!',
          zh: '这周末找个时间喝杯咖啡碰面聊聊吧！',
        },
        {
          label: '更委婉地道',
          en: 'It has been a while—are you free to catch up later this week?',
          zh: '好久不见了，这周晚些时候有空聚一下吗？',
        },
      ],
    };
  }
  if (has(/对齐|达成一致|明白|说好|确认好/)) {
    return {
      mode: 'mock',
      chunk: { en: 'on the same page', zh: '想法一致/信息对齐' },
      options: [
        {
          label: '直接自然',
          en: 'Just want to make sure we are on the same page before moving forward.',
          zh: '推进之前想再确认一下，咱们两边信息都对齐。',
        },
        {
          label: '更委婉地道',
          en: 'Great, sounds like we are on the same page on the next step.',
          zh: '太好了，看来咱们对下一步安排已经达成一致。',
        },
      ],
    };
  }
  if (has(/太赶|来不及|时间紧|卡点|差点/)) {
    return {
      mode: 'mock',
      chunk: { en: 'cut it close', zh: '时间卡得很紧/险些来不及' },
      options: [
        {
          label: '直接自然',
          en: 'That timeline is cutting it pretty close for us.',
          zh: '那个时间节点对我们来说卡得太紧了。',
        },
        {
          label: '更委婉地道',
          en: 'I do not want to cut it close, so let us leave one extra day.',
          zh: '我不想卡得太死，咱们还是多留一天缓冲吧。',
        },
      ],
    };
  }
  if (has(/没空|改天|下次|太忙|抽不开身/)) {
    return {
      mode: 'mock',
      chunk: { en: 'take a rain check', zh: '改天再约/下次补上' },
      options: [
        {
          label: '直接自然',
          en: 'I am swamped today—can I take a rain check until tomorrow?',
          zh: '我今天实在忙不过来，能改约明天吗？',
        },
        {
          label: '更委婉地道',
          en: 'So sorry, something urgent came up. Let us take a rain check for this week.',
          zh: '真不好意思临时有急事，咱们这周另约个时间吧。',
        },
      ],
    };
  }
  if (has(/账单|退房|维修|检查|核对/)) {
    return {
      mode: 'mock',
      chunk: { en: 'look into it', zh: '查一下/核实情况' },
      options: [
        {
          label: '直接自然',
          en: 'Could you look into it and send me a quick reply?',
          zh: '能帮我查一下然后简单回我一句吗？',
        },
        {
          label: '更委婉地道',
          en: 'Thanks for flagging—I will look into the details right away.',
          zh: '谢谢提醒，我马上核实一下具体细节。',
        },
      ],
    };
  }

  if (params.activeTarget) {
    return {
      mode: 'mock',
      chunk: { en: params.activeTarget.canonicalForm, zh: params.activeTarget.zh },
      options: [
        {
          label: '直接自然',
          en: `I got it—let us ${params.activeTarget.canonicalForm} and confirm today.`,
          zh: `明白，咱们用「${params.activeTarget.zh}」来定一下今天的安排。`,
        },
        {
          label: '更委婉地道',
          en: `Thanks for the update! Would it work if we ${params.activeTarget.canonicalForm}?`,
          zh: `感谢同步！如果咱们「${params.activeTarget.zh}」，你看合适吗？`,
        },
      ],
    };
  }

  if (params.circle === 'LIFE') {
    return {
      mode: 'mock',
      chunk: { en: 'work for you', zh: '对你来说方便/合适' },
      options: [
        {
          label: '直接自然',
          en: 'Sure, let me know what time works best for you.',
          zh: '好的，你告诉我哪个时间对你最方便就行。',
        },
        {
          label: '更委婉地道',
          en: 'That sounds good—would tomorrow morning work for you?',
          zh: '听起来不错，明天早上对你来说方便吗？',
        },
      ],
    };
  }
  if (params.circle === 'SOCIAL') {
    return {
      mode: 'mock',
      chunk: { en: 'sounds good to me', zh: '我觉得挺好的' },
      options: [
        {
          label: '直接自然',
          en: 'Sounds good to me! Just text me before you head out.',
          zh: '我觉得挺好的！你出门前发我消息就行。',
        },
        {
          label: '更委婉地道',
          en: 'Totally works for me—looking forward to catching up soon!',
          zh: '我这边完全没问题，期待很快见面聊！',
        },
      ],
    };
  }

  return {
    mode: 'mock',
    chunk: { en: 'keep you posted', zh: '随时向你同步进展' },
    options: [
      {
        label: '直接自然',
        en: 'Got it—let me confirm the details and keep you posted.',
        zh: '明白，我确认一下细节后马上同步给你。',
      },
      {
        label: '更委婉地道',
        en: 'Thanks for letting me know. Does this plan work on your end?',
        zh: '谢谢告知。这个方案你那边方便推进吗？',
      },
    ],
  };
}

/**
 * 「中文嘴替」：把用户想表达的中文意图，结合最近对话上下文，转成 1 个核心词块 + 2 条地道口语回复
 */
export async function translateChineseIntent(params: {
  intentZh: string;
  friend: { name: string; roleLabel: string; circle: FocusCircle | null; interactionMode?: InteractionMode };
  history: Array<{ sender: 'USER' | 'FRIEND'; textEn: string }>;
  activeTarget?: { canonicalForm: string; zh: string } | null;
  userPersona?: UserPersonaContext | null;
  sceneBrief?: SceneBrief | null;
  speakLevel?: SpeakLevel | null;
}): Promise<TranslateIntentResult> {
  const cleanIntent = params.intentZh.trim();
  const mode: InteractionMode = params.friend.interactionMode ?? (params.friend.circle === 'SOCIAL' ? 'CASUAL' : 'SCENARIO');
  if (!isDoubaoLive()) {
    return buildMockTranslateIntent({
      intentZh: cleanIntent,
      circle: params.friend.circle,
      interactionMode: mode,
      personaType: params.userPersona?.personaType,
      activeTarget: params.activeTarget,
    });
  }

  try {
    const recent = params.history
      .slice(-6)
      .map((h) => `${h.sender === 'USER' ? 'Learner' : params.friend.name}: ${h.textEn}`)
      .join('\n');
    const personaBlock = buildUserPersonaPromptBlock(params.userPersona, { mode });
    const sceneBlock = buildSceneBriefPromptBlock(params.sceneBrief);

    const prompt = [
      `You are a spoken-English coach helping a Chinese adult learner reply to ${params.friend.name} (${params.friend.roleLabel}).`,
      personaBlock,
      sceneBlock,
      recent ? `Recent chat context:\n${recent}` : '',
      params.activeTarget
        ? `If natural for the intent, consider weaving in "${params.activeTarget.canonicalForm}" (${params.activeTarget.zh}).`
        : '',
      `The learner wants to say in Chinese: "${cleanIntent}"`,
      params.speakLevel === 'ZERO'
        ? 'Keep sentences short and easy to pronounce (8~14 words).'
        : 'Keep sentences conversational and natural (10~20 words).',
      'Provide:',
      '1) ONE reusable natural English chunk (2~5 words) with concise Chinese meaning.',
      '2) TWO natural spoken reply options (NOT textbook-stiff): label "直接自然" and "更委婉地道".',
      'Return ONLY valid JSON: {"chunk":{"en":"...","zh":"..."},"options":[{"label":"直接自然","en":"...","zh":"..."},{"label":"更委婉地道","en":"...","zh":"..."}]}',
    ]
      .filter(Boolean)
      .join('\n');

    const raw = await callDoubaoChat([{ role: 'user', content: prompt }], 0.55, 360);
    const parsed = extractJsonObject<{
      chunk?: { en?: string; zh?: string };
      options?: Array<{ label?: string; en?: string; zh?: string }>;
    }>(raw);

    if (
      parsed?.chunk?.en &&
      parsed.chunk.zh &&
      Array.isArray(parsed.options) &&
      parsed.options.length >= 2 &&
      parsed.options[0]?.en &&
      parsed.options[1]?.en
    ) {
      return {
        mode: 'live',
        chunk: { en: parsed.chunk.en.trim(), zh: parsed.chunk.zh.trim() },
        options: parsed.options.slice(0, 2).map((o, idx) => ({
          label: o.label?.trim() || (idx === 0 ? '直接自然' : '更委婉地道'),
          en: (o.en ?? '').trim(),
          zh: (o.zh ?? '').trim(),
        })),
      };
    }

    return buildMockTranslateIntent({
      intentZh: cleanIntent,
      circle: params.friend.circle,
      interactionMode: mode,
      personaType: params.userPersona?.personaType,
      activeTarget: params.activeTarget,
    });
  } catch (err) {
    console.warn('[doubao.translateChineseIntent] 调用豆包失败，已平滑降级:', (err as Error).message);
    return buildMockTranslateIntent({
      intentZh: cleanIntent,
      circle: params.friend.circle,
      interactionMode: mode,
      personaType: params.userPersona?.personaType,
      activeTarget: params.activeTarget,
    });
  }
}

type UpgradeRuleContext = { isTradeScenario: boolean };

const INLINE_UPGRADE_RULES: Array<{
  pattern: RegExp;
  phrase: string;
  buildSentence: (text: string, match: RegExpMatchArray, ctx: UpgradeRuleContext) => string;
  tipZh: string | ((ctx: UpgradeRuleContext) => string);
}> = [
  {
    pattern: /\b(?:very|so|really)\s+like\b/i,
    phrase: 'really enjoy',
    buildSentence: (t, m) => t.replace(m[0], 'really enjoy'),
    tipZh: '英文里不说 very like，用 really enjoy 或 really like 更自然',
  },
  {
    pattern: /\b(open|close)\s+the\s+(light|lights|ac|air conditioner|heater|tv|fan)\b/i,
    phrase: 'turn on / turn off',
    buildSentence: (t, m) =>
      t.replace(m[0], `${m[1].toLowerCase() === 'open' ? 'turn on' : 'turn off'} the ${m[2]}`),
    tipZh: '电器开关用 turn on / turn off，不用 open / close',
  },
  {
    pattern: /\b(?:delay|postpone|move back|put off)\s+(?:the\s+)?(?:schedule|delivery|shipment|deadline|date)\b/i,
    phrase: 'push back the schedule',
    buildSentence: () => 'Could we push back the schedule by a couple of days?',
    tipZh: '说推迟排期或时间，用 push back the schedule 更有协商感',
  },
  {
    pattern: /\b(?:pay|bear|afford)\s+(?:the\s+)?(?:extra\s+)?(?:money|cost|fee|freight|shipping)\b/i,
    phrase: 'cover the extra cost',
    buildSentence: (_t, _m, ctx) =>
      ctx.isTradeScenario
        ? 'Who will cover the extra freight cost for this order?'
        : 'No worries, I can cover the extra cost this time.',
    tipZh: (ctx) =>
      ctx.isTradeScenario
        ? '说“承担额外费用”，老外常说 cover the extra cost / freight'
        : '说“承担额外费用”，口语里直接说 cover the extra cost 更自然',
  },
  {
    pattern: /\b(?:tell|inform|notice)\s+you\s+(?:later|soon|next time)\b/i,
    phrase: 'keep you posted',
    buildSentence: () => 'I will check on my end and keep you posted.',
    tipZh: '用 keep you posted 比 tell you later 更有跟进感',
  },
  {
    pattern: /\b(?:handle|solve|fix|deal with)\s+(?:this|the)\s+(?:problem|issue|thing)\b/i,
    phrase: 'sort it out',
    buildSentence: () => 'No worries, I will sort it out today.',
    tipZh: '日常和职场说“把这事处理好”，直接说 sort it out 最地道',
  },
  {
    pattern: /\bhow to say\b/i,
    phrase: 'how should I put it',
    buildSentence: (t, m) => t.replace(m[0], 'how should I put it'),
    tipZh: '想表达“怎么说呢”，母语者常说 how should I put it',
  },
  {
    pattern: /\b(?:it is ok|it's ok|no problem|ok)\s+for\s+me\b/i,
    phrase: 'that works for me',
    buildSentence: () => 'That works for me—let us go with that.',
    tipZh: '表示方案/时间合适，说 that works for me 更地道',
  },
  {
    pattern: /\bwait\s+me\b/i,
    phrase: 'bear with me',
    buildSentence: (t, m) => t.replace(m[0], 'bear with me'),
    tipZh: 'wait 是不及物动词要说 wait for me；请人稍等可用 bear with me',
  },
  {
    pattern: /\b(?:time is|schedule is)\s+(?:very\s+|too\s+)?tight\b/i,
    phrase: 'cutting it close',
    buildSentence: () => 'That schedule is cutting it a bit close for us.',
    tipZh: '时间卡得很紧，老外常说 cutting it close',
  },
  {
    pattern: /\b(?:have the\s+)?same\s+(?:idea|understanding|thought)\b/i,
    phrase: 'on the same page',
    buildSentence: () => 'Glad we are on the same page about the plan.',
    tipZh: '确认大家理解一致，用 on the same page 简洁自然',
  },
  {
    pattern: /\b(?:share|divide)\s+(?:the\s+)?(?:money|cost|bill|fee)|pay\s+half\b/i,
    phrase: 'split the cost',
    buildSentence: () => 'How about we split the cost between us?',
    tipZh: '平摊/分摊费用，直接说 split the cost 或 split the bill',
  },
  {
    pattern: /\b(?:price|it)\s+is\s+(?:too\s+)?expensive\b/i,
    phrase: 'a bit steep',
    buildSentence: (_t, _m, ctx) =>
      ctx.isTradeScenario
        ? 'That quote feels a bit steep for this batch.'
        : 'Honestly, that feels a bit steep for me.',
    tipZh: '委婉说价格偏高，用 a bit steep 比 too expensive 更柔和',
  },
  {
    pattern: /\b(discuss\s+about|return\s+back|repeat\s+again)\b/i,
    phrase: '去掉多余介词/副词',
    buildSentence: (t) =>
      t
        .replace(/\bdiscuss\s+about\b/gi, 'discuss')
        .replace(/\breturn\s+back\b/gi, 'return')
        .replace(/\brepeat\s+again\b/gi, 'repeat'),
    tipZh: 'discuss / return / repeat 本身已含对应含义，后面不用再加 about / back / again',
  },
];

/**
 * 聊中中式轻升级：克制检测中式直译或可显著更地道的表达（不打断好友正常回复，严格贴合用户背景）
 */
export async function detectInlineUpgrade(params: {
  userText: string;
  circle: FocusCircle | null;
  interactionMode?: InteractionMode;
  userPersona?: UserPersonaContext | null;
  semanticHits?: Array<{ canonicalForm: string; zh?: string }>;
  lastFriendMessage?: string | null;
}): Promise<InlineUpgrade | null> {
  const clean = params.userText.trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length < 3) return null;

  const isTradeScenario =
    params.interactionMode !== 'CASUAL' &&
    (params.userPersona?.personaType === 'TRADE_GLOBAL' ||
      (params.circle === 'TRADE' &&
        params.userPersona?.personaType !== 'DAILY_DOMESTIC' &&
        params.userPersona?.personaType !== 'GENERAL_WORK'));
  const ruleCtx: UpgradeRuleContext = { isTradeScenario };

  for (const rule of INLINE_UPGRADE_RULES) {
    const match = clean.match(rule.pattern);
    if (match) {
      return {
        phrase: rule.phrase,
        nativeSentence: rule.buildSentence(clean, match, ruleCtx).trim(),
        tipZh: typeof rule.tipZh === 'function' ? rule.tipZh(ruleCtx) : rule.tipZh,
      };
    }
  }

  if (isDoubaoLive() && words.length >= 4) {
    try {
      const personaBlock = buildUserPersonaPromptBlock(params.userPersona, { mode: 'EVA' });
      const prompt = [
        'You are Eva, a calm spoken-English coach.',
        personaBlock,
        params.lastFriendMessage ? `Friend just asked: "${params.lastFriendMessage}"` : '',
        `Learner replied: "${clean}"`,
        'Only if there is a clear Chinglish literal translation, grammar slip, or a much more natural native phrase matching this exact conversation tone, return ONE gentle upgrade.',
        'If the learner sentence is already natural and clear, return {"upgrade":null}. Be conservative—do not nitpick minor style differences.',
        'Return ONLY JSON: {"upgrade":null} OR {"upgrade":{"phrase":"<2-5 word chunk>","nativeSentence":"<natural full sentence>","tipZh":"<one short Chinese tip under 28 chars>"}}',
      ]
        .filter(Boolean)
        .join('\n');

      const raw = await callDoubaoChat([{ role: 'user', content: prompt }], 0.2, 180);
      const parsed = extractJsonObject<{
        upgrade?: { phrase?: string; nativeSentence?: string; tipZh?: string } | null;
      }>(raw);
      if (parsed?.upgrade?.phrase && parsed.upgrade.nativeSentence && parsed.upgrade.tipZh) {
        return {
          phrase: parsed.upgrade.phrase.trim(),
          nativeSentence: parsed.upgrade.nativeSentence.trim(),
          tipZh: parsed.upgrade.tipZh.trim(),
        };
      }
    } catch {
      // 轻提示失败静默跳过，绝不影响聊天主流程
    }
  }

  const semantic = params.semanticHits?.[0];
  if (semantic) {
    return {
      phrase: semantic.canonicalForm,
      nativeSentence: `We can ${semantic.canonicalForm} and confirm today.`,
      tipZh: `意思已表达清楚，试试直接用 ${semantic.canonicalForm} 会更地道`,
    };
  }

  return null;
}

const LINKING_TIPS_DICT: Array<{
  pattern: RegExp;
  soundHint: string;
  explainZh: string;
}> = [
  { pattern: /\bsort it out\b/i, soundHint: '听起来像 sor-di-dout', explainZh: '辅音+元音连读' },
  { pattern: /\bwork it out\b/i, soundHint: '听起来像 wor-ki-tout', explainZh: '辅音+元音连读' },
  { pattern: /\bfigure it out\b/i, soundHint: '听起来像 fi-gyer-ri-dout', explainZh: '辅音+元音连读' },
  { pattern: /\bcheck it out\b/i, soundHint: '听起来像 che-ki-tout', explainZh: '辅音+元音连读' },
  { pattern: /\bnot at all\b/i, soundHint: '听起来像 no-da-tall', explainZh: '连续连读与浊化' },
  { pattern: /\bat all\b/i, soundHint: '听起来像 a-tall', explainZh: '辅音+元音连读' },
  { pattern: /\bgoing to\b/i, soundHint: '口语常弱读成 gonna', explainZh: '高频弱读缩合' },
  { pattern: /\bwant to\b/i, soundHint: '口语常弱读成 wanna', explainZh: '高频弱读缩合' },
  { pattern: /\bhave to\b/i, soundHint: '口语常弱读成 haf-ta', explainZh: '清化与弱读' },
  { pattern: /\bneed to\b/i, soundHint: '口语常连成 nee-da', explainZh: '弱读与鼻音连读' },
  { pattern: /\bgot to\b/i, soundHint: '口语常弱读成 gotta', explainZh: '高频弱读缩合' },
  { pattern: /\bcould you\b/i, soundHint: '听起来像 cou-joo', explainZh: 'd+y 同化连读' },
  { pattern: /\bwould you\b/i, soundHint: '听起来像 wou-joo', explainZh: 'd+y 同化连读' },
  { pattern: /\bdid you\b/i, soundHint: '听起来像 di-joo', explainZh: 'd+y 同化连读' },
  { pattern: /\bdo you\b/i, soundHint: '常弱读成 dya / dyu', explainZh: '弱读连音' },
  { pattern: /\bdon't you\b/i, soundHint: '听起来像 don-choo', explainZh: 't+y 同化连读' },
  { pattern: /\bcan you\b/i, soundHint: '听起来像 can-ya', explainZh: '弱读连读' },
  { pattern: /\blet me\b/i, soundHint: '口语常弱读成 lemme', explainZh: '失爆同化弱读' },
  { pattern: /\blet us\b/i, soundHint: '听起来像 le-tus / let’s', explainZh: '辅音+元音连读' },
  { pattern: /\bkind of\b/i, soundHint: '口语常弱读成 kinda', explainZh: '虚词弱读连音' },
  { pattern: /\bsort of\b/i, soundHint: '口语常弱读成 sorta', explainZh: '虚词弱读连音' },
  { pattern: /\ba lot of\b/i, soundHint: '听起来像 a-lo-dov', explainZh: '连读与弱读' },
  { pattern: /\bon our end\b/i, soundHint: '听起来像 o-nou-rend', explainZh: '辅音+元音连读' },
  { pattern: /\bon your end\b/i, soundHint: '听起来像 on-yo-rend', explainZh: 'r 音连读' },
  { pattern: /\bcatch up\b/i, soundHint: '听起来像 ca-chup', explainZh: '辅音+元音连读' },
  { pattern: /\bwrap up\b/i, soundHint: '听起来像 wra-pup', explainZh: '辅音+元音连读' },
  { pattern: /\bfollow up\b/i, soundHint: '听起来像 fo-lo-wup', explainZh: '元音+元音滑音连读' },
  { pattern: /\blook into\b/i, soundHint: '听起来像 loo-kin-to', explainZh: '辅音+元音连读' },
  { pattern: /\bcome up\b/i, soundHint: '听起来像 cu-mup', explainZh: '辅音+元音连读' },
  { pattern: /\bright away\b/i, soundHint: '听起来像 righ-da-way', explainZh: 't 弱化连读' },
  { pattern: /\bget a\b/i, soundHint: '听起来像 ge-da', explainZh: 't 闪音连读' },
  { pattern: /\bgot a\b/i, soundHint: '听起来像 go-da', explainZh: 't 闪音连读' },
  { pattern: /\bfor a\b/i, soundHint: '听起来像 fe-ra', explainZh: '弱读与 r 连读' },
  { pattern: /\bfor you\b/i, soundHint: '常弱读成 fer-yoo', explainZh: '介词弱读' },
  { pattern: /\bis it\b/i, soundHint: '听起来像 i-zit', explainZh: '辅音+元音连读' },
  { pattern: /\bin a\b/i, soundHint: '听起来像 i-na', explainZh: '辅音+元音连读' },
  { pattern: /\bon a\b/i, soundHint: '听起来像 o-na', explainZh: '辅音+元音连读' },
  { pattern: /\bcheck in\b/i, soundHint: '听起来像 che-kin', explainZh: '辅音+元音连读' },
  { pattern: /\bcheck out\b/i, soundHint: '听起来像 che-kout', explainZh: '辅音+元音连读' },
  { pattern: /\bjust a\b/i, soundHint: '听起来像 jus-ta', explainZh: '辅音+元音连读' },
  { pattern: /\bpick up\b/i, soundHint: '听起来像 pi-kup', explainZh: '辅音+元音连读' },
  { pattern: /\bset up\b/i, soundHint: '听起来像 se-tup', explainZh: '辅音+元音连读' },
  { pattern: /\block in\b/i, soundHint: '听起来像 lo-kin', explainZh: '辅音+元音连读' },
  { pattern: /\bpush back\b/i, soundHint: 'sh+b 紧凑过渡不加元音', explainZh: '辅音连缀过渡' },
];

const VOWEL_LINK_TARGETS = new Set([
  'it', 'up', 'in', 'out', 'on', 'a', 'an', 'us', 'our', 'all', 'about', 'around', 'ahead', 'away', 'at', 'of', 'over',
]);

function findAlgorithmicLinkingTip(textEn: string): LinkingTip | null {
  const words = textEn
    .replace(/[—–]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-zA-Z']+|[^a-zA-Z']+$/g, ''))
    .filter(Boolean);

  for (let i = 0; i < words.length - 1; i++) {
    const w1 = words[i];
    const w2 = words[i + 1];
    const l1 = w1.toLowerCase();
    const l2 = w2.toLowerCase();
    if (
      l1.length >= 2 &&
      /[bcdfghjklmnpqrstvwxz]$/.test(l1) &&
      VOWEL_LINK_TARGETS.has(l2)
    ) {
      const lastChar = l1.slice(-1);
      const stem = l1.slice(0, -1);
      return {
        snippet: `${w1} ${w2}`,
        soundHint: `连读成 ${stem}-${lastChar}${l2}`,
        explainZh: '辅音+元音连读',
      };
    }
  }
  return null;
}

/**
 * 点「听不懂」时提取 1 处连读/弱读听觉提示（词典优先 -> 豆包补充 -> 辅元连读规则兜底）
 */
export async function detectLinkingTip(textEn: string): Promise<LinkingTip | null> {
  const clean = textEn.trim();
  if (!clean) return null;

  for (const item of LINKING_TIPS_DICT) {
    const match = clean.match(item.pattern);
    if (match) {
      return {
        snippet: match[0],
        soundHint: item.soundHint,
        explainZh: item.explainZh,
      };
    }
  }

  if (isDoubaoLive()) {
    try {
      const prompt = [
        `Sentence: "${clean}"`,
        'Pick ONE most noticeable connected speech phenomenon (linking, weak form, or elision) in this sentence for a Chinese learner.',
        'Return ONLY JSON: {"snippet":"<2-3 exact words from sentence>","soundHint":"听起来像 <easy phonetic hint>","explainZh":"<4-8 Chinese chars like 辅音连读 / 弱读缩合>"}',
      ].join('\n');
      const raw = await callDoubaoChat([{ role: 'user', content: prompt }], 0.2, 120);
      const parsed = extractJsonObject<Partial<LinkingTip>>(raw);
      if (parsed?.snippet && parsed.soundHint && parsed.explainZh) {
        return {
          snippet: parsed.snippet.trim(),
          soundHint: parsed.soundHint.trim(),
          explainZh: parsed.explainZh.trim(),
        };
      }
    } catch {
      // 失败回落到本地辅元连读规则
    }
  }

  return findAlgorithmicLinkingTip(clean);
}

const DRILL_STOP_WORDS = new Set([
  'a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'for', 'by', 'with', 'and', 'or', 'but',
  'i', 'we', 'you', 'they', 'he', 'she', 'it', 'my', 'our', 'your', 'is', 'am', 'are', 'be',
  'do', 'does', 'did', 'can', 'could', 'will', 'would', 'should', 'please', 'just', 'that', 'this',
]);

function tokenizeDrillText(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\b(i'm|we're|you're|they're|it's|that's|can't|won't|don't|didn't|let's|i'll|we'll|you'll)\b/g, (m) => ({
      "i'm": 'i am',
      "we're": 'we are',
      "you're": 'you are',
      "they're": 'they are',
      "it's": 'it is',
      "that's": 'that is',
      "can't": 'can not',
      "won't": 'will not',
      "don't": 'do not',
      "didn't": 'did not',
      "let's": 'let us',
      "i'll": 'i will',
      "we'll": 'we will',
      "you'll": 'you will',
    }[m] ?? m))
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export type DrillEvalResult = {
  passed: boolean;
  score: number;
  matchedWords: string[];
  feedbackZh: string;
  upgradeEn?: string | null;
  mode: 'local' | 'live';
};

/**
 * 句型内化语义判定：
 * 1) 过滤虚词后检查核心实词命中率（>= 0.72 直接秒过）
 * 2) 处于灰区时调用豆包轻量语义判分，允许同义地道表达通过并给 1 句微调提示
 */
export async function evaluateSentenceDrill(params: {
  spoken: string;
  targetEn: string;
  promptZh: string;
  skeleton?: string;
  keyPhrases?: string[];
  speakLevel?: SpeakLevel | null;
}): Promise<DrillEvalResult> {
  const spoken = params.spoken.trim();
  const hanCount = (spoken.match(/\p{Script=Han}/gu) ?? []).length;
  const latinCount = (spoken.match(/[a-zA-Z]/g) ?? []).length;
  if (!spoken || latinCount < 2 || hanCount > latinCount) {
    return {
      passed: false,
      score: 0,
      matchedWords: [],
      feedbackZh: '没听清英文内容，请按住用英文把意思说出来',
      mode: 'local',
    };
  }

  const spokenTokens = tokenizeDrillText(spoken);
  const spokenSet = new Set(spokenTokens);
  const targetTokens = tokenizeDrillText(params.targetEn);
  const contentTargets = targetTokens.filter((t) => !DRILL_STOP_WORDS.has(t));
  const checkPool = contentTargets.length >= 2 ? contentTargets : targetTokens;

  const matchedWords: string[] = [];
  for (const tok of targetTokens) {
    if (
      spokenSet.has(tok) ||
      [...spokenSet].some(
        (s) => s.length >= 4 && tok.length >= 4 && (s.startsWith(tok.slice(0, 4)) || tok.startsWith(s.slice(0, 4))),
      )
    ) {
      matchedWords.push(tok);
    }
  }

  const matchedContentCount = checkPool.filter((tok) =>
    spokenSet.has(tok) ||
    [...spokenSet].some(
      (s) => s.length >= 4 && tok.length >= 4 && (s.startsWith(tok.slice(0, 4)) || tok.startsWith(s.slice(0, 4))),
    ),
  ).length;
  const contentScore = matchedContentCount / Math.max(1, checkPool.length);

  const lowerSpoken = spoken.toLowerCase();
  const hitKeyPhrase = (params.keyPhrases ?? []).some((p) => lowerSpoken.includes(p.toLowerCase()));

  if (contentScore >= 0.72 || (hitKeyPhrase && contentScore >= 0.45 && spokenTokens.length >= 4)) {
    return {
      passed: true,
      score: Number(contentScore.toFixed(2)),
      matchedWords,
      feedbackZh: '很顺口！核心表达已经准确说出来了',
      mode: 'local',
    };
  }

  if (spokenTokens.length >= 3 && isDoubaoLive()) {
    try {
      const prompt = [
        'You evaluate an adult Chinese learner practicing an English speaking drill.',
        `Chinese scenario prompt: "${params.promptZh}"`,
        params.skeleton ? `Pattern skeleton: "${params.skeleton}"` : '',
        `Reference answer: "${params.targetEn}"`,
        `Learner actually said (ASR): "${spoken}"`,
        'Pass if the learner clearly expressed the intended meaning in understandable spoken English, even if they paraphrased or used synonyms. Ignore minor ASR punctuation/typos.',
        'Return ONLY JSON: {"passed":true|false,"feedbackZh":"<concise encouraging Chinese feedback <=24 chars>","upgradeEn":"<optional cleaner spoken English sentence or null>"}',
      ]
        .filter(Boolean)
        .join('\n');

      const raw = await callDoubaoChat([{ role: 'user', content: prompt }], 0.2, 160);
      const parsed = extractJsonObject<{ passed?: boolean; feedbackZh?: string; upgradeEn?: string | null }>(raw);
      if (typeof parsed?.passed === 'boolean') {
        return {
          passed: parsed.passed,
          score: Number(Math.max(contentScore, parsed.passed ? 0.75 : contentScore).toFixed(2)),
          matchedWords,
          feedbackZh:
            parsed.feedbackZh?.trim() ||
            (parsed.passed ? '意思表达很清楚，通过！' : '意思还差一点，试试套用上面的句型再说一遍'),
          upgradeEn: parsed.upgradeEn?.trim() || null,
          mode: 'live',
        };
      }
    } catch {
      // 回落本地规则
    }
  }

  const passThreshold = params.speakLevel === 'ZERO' ? 0.45 : 0.5;
  const passed = contentScore >= passThreshold && spokenTokens.length >= Math.min(3, targetTokens.length);
  return {
    passed,
    score: Number(contentScore.toFixed(2)),
    matchedWords,
    feedbackZh: passed
      ? '核心意思说出来了，多读一遍会更顺口'
      : '差一点点，试试把关键词带出来再说一遍',
    mode: 'local',
  };
}

/**
 * 从「每日单词 / 每日句型 / 每日阅读 / 生词笔记」带场景进入好友对话时，
 * 生成一条精准承接该学习主题、贴合用户资料卡、但绝不剧透目标短语的好友开场语音。
 */
export async function generatePracticeOpener(params: {
  friend: {
    name: string;
    roleLabel: string;
    circle: FocusCircle | null;
    interactionMode?: InteractionMode;
    systemPrompt: string;
  };
  source: 'WORDS' | 'SENTENCE' | 'READING' | 'NOTES';
  title: string;
  promptZh?: string;
  readingTitle?: string;
  readingSummary?: string;
  targetChunks: Array<{ canonicalForm: string; zh: string }>;
  shortReplies?: boolean;
  userPersona?: UserPersonaContext | null;
  sceneBrief?: SceneBrief | null;
  memorySummary?: string | null;
}): Promise<{ en: string; zh: string; mode: 'live' | 'mock' }> {
  const hiddenTargets: HiddenTargetBrief[] = params.targetChunks.map((c, idx) => ({
    chunkId: `practice_${idx}`,
    canonicalForm: c.canonicalForm,
    zh: c.zh,
    highlightInHint: true,
    hit: false,
  }));
  const callName = getDisplayCallName(params.userPersona);
  const greetingPrefix = callName ? `Hey ${callName}, ` : 'Hey, ';
  const zhGreeting = callName ? `嗨 ${callName}，` : '嗨，';

  const buildFallback = (): { en: string; zh: string; mode: 'mock' } => {
    if (params.source === 'READING') {
      const topic = params.readingTitle || params.title;
      return {
        en: `${greetingPrefix}I just read something about "${topic}". What is your take on that?`,
        zh: `${zhGreeting}我刚看到一篇关于《${params.readingSummary || params.title}》的内容，你怎么看？`,
        mode: 'mock',
      };
    }
    if (params.source === 'SENTENCE') {
      if (params.friend.circle === 'LIFE') {
        return {
          en: `${greetingPrefix}quick check—what happened with that issue we talked about, and how should we handle it?`,
          zh: `${zhGreeting}正好问一下，关于「${params.title}」这件事你打算怎么处理？`,
          mode: 'mock',
        };
      }
      if (params.friend.interactionMode === 'CASUAL' || params.friend.circle === 'SOCIAL') {
        return {
          en: `${greetingPrefix}good timing—how has your week been, and what is on your mind lately?`,
          zh: `${zhGreeting}正好碰上，你这周过得怎么样，最近在忙些什么？`,
          mode: 'mock',
        };
      }
      return {
        en: `${greetingPrefix}quick update needed on our plan—any changes I should know about today?`,
        zh: `${zhGreeting}快速确认一下「${params.title}」的安排——今天有什么变动需要同步我吗？`,
        mode: 'mock',
      };
    }
    return {
      en: `${greetingPrefix}got a quick minute? Tell me what is going on and how you want to handle it.`,
      zh: `${zhGreeting}有空聊一分钟吗？跟我说说现在是什么情况、你打算怎么处理。`,
      mode: 'mock',
    };
  };

  if (!isDoubaoLive()) return buildFallback();

  const mode: InteractionMode = params.friend.interactionMode ?? (params.friend.circle === 'SOCIAL' ? 'CASUAL' : 'SCENARIO');
  const personaBlock = buildUserPersonaPromptBlock(params.userPersona, { mode });
  const sceneBlock = buildSceneBriefPromptBlock(params.sceneBrief);

  const sourceHint =
    params.source === 'READING'
      ? `The learner just listened to a short article titled "${params.readingTitle || params.title}" (${params.readingSummary || ''}). Bring up this topic naturally like a friend who also saw/heard about it, and ask one concrete, easy opinion or experience question.`
      : params.source === 'SENTENCE'
        ? `The learner just practiced the scenario "${params.title}"${params.promptZh ? ` (${params.promptZh})` : ''}. Open with ONE realistic, natural spoken cue in this exact scenario so the learner can immediately reply using what they practiced.`
        : `The learner wants to practice expressing "${params.targetChunks.map((c) => c.zh).join(' / ')}" in a natural chat. Create ONE concrete everyday/work question or situation where replying with that idea feels completely natural.`;

  const prompt = [
    params.friend.systemPrompt,
    personaBlock,
    sceneBlock,
    params.memorySummary ? `Long-term memory with this learner: ${params.memorySummary}` : '',
    sourceHint,
    params.shortReplies
      ? 'Keep your English message short and easy (10-16 words).'
      : 'Keep your English message natural and concise (14-24 words).',
    params.targetChunks.length
      ? `CRITICAL: NEVER say any of these target phrases verbatim in your message: ${params.targetChunks.map((c) => `"${c.canonicalForm}"`).join(', ')}. Let the learner say them!`
      : '',
    'Return ONLY JSON: {"en":"<your natural spoken English opener>","zh":"<natural Chinese translation>"}',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const raw = await callDoubaoChat([{ role: 'user', content: prompt }], 0.65, 180);
    const parsed = extractJsonObject<{ en?: string; zh?: string }>(raw);
    if (parsed?.en && parsed?.zh && !containsHiddenTarget(parsed.en, hiddenTargets)) {
      return { en: parsed.en.trim(), zh: parsed.zh.trim(), mode: 'live' };
    }
  } catch {
    // 失败平滑回落
  }

  return buildFallback();
}
