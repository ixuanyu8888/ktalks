import type { FocusCircle, InteractionMode } from '@prisma/client';
import { config } from '../../config.js';
import { truncateChars } from '../../lib/http.js';
import { buildUserPersonaPromptBlock, type UserPersonaContext } from '../persona.js';
import { extractJsonObject } from './doubao.js';

function isDeepSeekLive(): boolean {
  return Boolean(config.deepseek.apiKey);
}

export type EvaReviewOutput = {
  youSaid: string;
  nativeSays: string;
  recommendedPhrase: string | null;
  comment: string;
  storySummary: string; // 严格 <= 20 字符
  memoryNote: string;
  globalMemoryNote: string;
  extractedEnglishName?: string | null;
  extractedInterests?: string[];
  nextDayFollowupEn: string;
  nextDayFollowupZh: string;
  mode: 'live' | 'mock';
  rawJson: Record<string, unknown>;
};

const CIRCLE_MOCK_REVIEW: Record<
  FocusCircle,
  {
    nativeSays: string;
    comment: string;
    summaryPrefix: string;
    followupEn: string;
    followupZh: string;
  }
> = {
  TRADE: {
    nativeSays: 'Could we push back the schedule by three days? We will cover the extra freight.',
    comment: '更直接、地道',
    summaryPrefix: '沟通推迟发货与运费',
    followupEn: 'Morning! Following up on yesterday’s schedule change—did the factory lock in Friday’s vessel yet?',
    followupZh: '早！跟进一下昨天说的排期调整——工厂那边的周五船期定下来了吗？',
  },
  LIFE: {
    nativeSays: 'Thanks for flagging it—could we sort it out tomorrow morning and keep each other posted?',
    comment: '更自然、礼貌',
    summaryPrefix: '沟通上门检修与费用',
    followupEn: 'Hey! Just checking in after yesterday—did everything get sorted out smoothly on your end?',
    followupZh: '嗨！顺便问一下昨天的事——你那边最后顺利搞定了吗？',
  },
  SOCIAL: {
    nativeSays: 'Sounds great—glad we finally got a chance to catch up today!',
    comment: '更松弛、像老友',
    summaryPrefix: '跨时区聊日常与近况',
    followupEn: 'Hey! Still smiling about our chat yesterday—how is your day shaping up over there today?',
    followupZh: '嗨！还在回味昨天咱们聊的——你那边今天过得怎么样？',
  },
};

function buildMockReview(params: {
  friendName: string;
  circle: FocusCircle | null;
  userMessages: string[];
  targetChunks: Array<{ canonicalForm: string; zh: string }>;
}): EvaReviewOutput {
  const circle: FocusCircle = params.circle ?? 'TRADE';
  const preset = CIRCLE_MOCK_REVIEW[circle];
  const candidateUtterances = params.userMessages.filter((t) => t.trim().length > 0);
  const longest =
    [...candidateUtterances].sort((a, b) => b.length - a.length)[0] ??
    'Sorry, the shipment will be three days late.';

  const target = params.targetChunks[0];
  const hitTargetAlready =
    target && longest.toLowerCase().includes(target.canonicalForm.toLowerCase());

  const nativeSays = hitTargetAlready
    ? preset.nativeSays
    : target
      ? `Actually, could we ${target.canonicalForm}? I will keep you posted.`
      : preset.nativeSays;

  const comment = hitTargetAlready ? '用词地道，可以直接这么说' : preset.comment;
  const storySummary = truncateChars(`昨天和${params.friendName}${preset.summaryPrefix}`, 20);
  const memoryNote = truncateChars(candidateUtterances.length ? longest.trim() : storySummary, 40);

  return {
    youSaid: longest,
    nativeSays,
    recommendedPhrase: target?.canonicalForm ?? null,
    comment,
    storySummary,
    memoryNote,
    globalMemoryNote: '',
    nextDayFollowupEn: preset.followupEn,
    nextDayFollowupZh: preset.followupZh,
    mode: 'mock',
    rawJson: {
      source: 'local_mock',
      friendName: params.friendName,
      storySummary,
      memoryNote,
    },
  };
}

/**
 * DeepSeek 强推理模型封装：
 * 同一次请求同时输出 Eva「你刚才说 vs 老外通常说」对比点评 + ≤20 字次日剧情摘要 + 次日好友自然续接开场 + 跨好友共享真实记忆。
 */
export async function generateEvaReviewAndSummary(params: {
  friendName: string;
  friendRoleLabel: string;
  circle: FocusCircle | null;
  interactionMode?: InteractionMode;
  transcript: Array<{ sender: 'USER' | 'FRIEND'; textEn: string }>;
  targetChunks: Array<{ canonicalForm: string; zh: string }>;
  semanticHits: string[];
  previousMemory?: string | null;
  userPersona?: UserPersonaContext | null;
}): Promise<EvaReviewOutput> {
  const userMessages = params.transcript.filter((m) => m.sender === 'USER').map((m) => m.textEn);

  if (!isDeepSeekLive()) {
    return buildMockReview({
      friendName: params.friendName,
      circle: params.interactionMode === 'CASUAL' ? 'SOCIAL' : params.circle,
      userMessages,
      targetChunks: params.targetChunks,
    });
  }

  const dialogueText = params.transcript
    .slice(-12)
    .map((m) => `${m.sender === 'USER' ? 'Learner' : params.friendName}: ${m.textEn}`)
    .join('\n');

  const personaBlock = buildUserPersonaPromptBlock(params.userPersona, { mode: 'EVA' });
  const isCasual = params.interactionMode === 'CASUAL';

  const prompt = [
    `You are Eva, the calm and restrained English teacher in ktalk. Review this conversation between the learner and ${params.friendName} (${params.friendRoleLabel}).`,
    personaBlock,
    `Conversation:\n${dialogueText}`,
    params.previousMemory ? `Already remembered by ${params.friendName}: ${params.previousMemory}` : '',
    params.targetChunks.length
      ? `Target chunks in this session: ${params.targetChunks.map((c) => `"${c.canonicalForm}" (${c.zh})`).join(', ')}`
      : '',
    params.semanticHits.length
      ? `The learner expressed the meaning of [${params.semanticHits.join(', ')}] in alternate words; praise gently and show the idiomatic chunk.`
      : '',
    'Tasks (output strictly ONE JSON object, no markdown fences):',
    '1. "youSaid": pick ONE concrete English sentence the learner just said.',
    '2. "nativeSays": show ONE idiomatic native alternative (ideally using a target chunk naturally).',
    '3. "recommendedPhrase": ONE 2-5 word idiomatic English phrase from nativeSays worth saving to vocabulary notes (e.g. "push back the schedule").',
    '4. "comment": 4~10 Chinese characters explaining why (e.g. "更直接、地道", "语气更缓和专业"). Never grade pronunciation.',
    '5. "storySummary": <= 18 Chinese characters summarizing what happened yesterday (e.g. "昨天和Alex沟通推迟周五发货"). MUST NOT exceed 20 characters.',
    `6. "nextDayFollowupEn": 15~22 English words from ${params.friendName} naturally following up on yesterday’s topic tomorrow.${isCasual ? ' Keep it cross-timezone; NEVER pretend to meet offline in the same city.' : ''}`,
    '7. "nextDayFollowupZh": Chinese translation of nextDayFollowupEn.',
    '8. "memoryNote": at most 40 characters in Chinese. Record one concrete detail or arrangement agreed in this conversation with this friend. Empty string if none. No semicolons.',
    '9. "globalMemoryNote": at most 36 characters in Chinese. Record ONLY a verified real-life fact disclosed by the learner about their real self (e.g. real city, real job, pet, hobby, upcoming real trip)—NEVER fictional roleplay details (e.g. pretend hotel/heater/shipment). Empty string if none. No semicolons.',
    '10. "extractedEnglishName": string or null—ONLY if the learner explicitly stated what English name/nickname to call them and it is not already in their profile.',
    '11. "extractedInterests": array of concise Chinese interest tags (e.g. ["咖啡奶茶","旅行"]) ONLY if newly disclosed by the learner, else [].',
    'JSON format: {"youSaid":"...","nativeSays":"...","recommendedPhrase":"...","comment":"...","storySummary":"...","memoryNote":"...","globalMemoryNote":"...","extractedEnglishName":null,"extractedInterests":[],"nextDayFollowupEn":"...","nextDayFollowupZh":"..."}',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const res = await fetch(`${config.deepseek.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.deepseek.apiKey}`,
      },
      body: JSON.stringify({
        model: config.deepseek.model || 'deepseek-reasoner',
        messages: [{ role: 'user', content: prompt }],
        response_format: { type: 'json_object' },
        temperature: 0.4,
        max_tokens: 2400,
      }),
      signal: AbortSignal.timeout(25_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`DeepSeek HTTP ${res.status}: ${errText.slice(0, 160)}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ finish_reason?: string; message?: { content?: string } }>;
    };
    const choice = data.choices?.[0];
    if (choice?.finish_reason === 'length') {
      throw new Error('DeepSeek JSON output was truncated');
    }
    const rawContent = choice?.message?.content?.trim() ?? '';
    const parsed = extractJsonObject<{
      youSaid?: string;
      nativeSays?: string;
      recommendedPhrase?: string;
      comment?: string;
      storySummary?: string;
      memoryNote?: string;
      globalMemoryNote?: string;
      extractedEnglishName?: string | null;
      extractedInterests?: string[];
      nextDayFollowupEn?: string;
      nextDayFollowupZh?: string;
    }>(rawContent);

    if (!parsed?.youSaid || !parsed?.nativeSays) {
      throw new Error('DeepSeek JSON parse incomplete');
    }

    const fallback = buildMockReview({
      friendName: params.friendName,
      circle: isCasual ? 'SOCIAL' : params.circle,
      userMessages,
      targetChunks: params.targetChunks,
    });

    return {
      youSaid: parsed.youSaid.trim(),
      nativeSays: parsed.nativeSays.trim(),
      recommendedPhrase:
        typeof parsed.recommendedPhrase === 'string' && parsed.recommendedPhrase.trim()
          ? parsed.recommendedPhrase.trim()
          : fallback.recommendedPhrase,
      comment: (parsed.comment ?? fallback.comment).trim(),
      storySummary: truncateChars(parsed.storySummary || fallback.storySummary, 20),
      memoryNote: truncateChars(typeof parsed.memoryNote === 'string' ? parsed.memoryNote.trim() : '', 40),
      globalMemoryNote: truncateChars(
        typeof parsed.globalMemoryNote === 'string' ? parsed.globalMemoryNote.trim() : '',
        36,
      ),
      extractedEnglishName:
        typeof parsed.extractedEnglishName === 'string' && parsed.extractedEnglishName.trim()
          ? parsed.extractedEnglishName.trim()
          : null,
      extractedInterests: Array.isArray(parsed.extractedInterests)
        ? parsed.extractedInterests.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : [],
      nextDayFollowupEn: (parsed.nextDayFollowupEn ?? fallback.nextDayFollowupEn).trim(),
      nextDayFollowupZh: (parsed.nextDayFollowupZh ?? fallback.nextDayFollowupZh).trim(),
      mode: 'live',
      rawJson: {
        provider: 'deepseek',
        model: config.deepseek.model,
        parsed,
      },
    };
  } catch (err) {
    console.warn('[deepseek.generateEvaReviewAndSummary] 调用 DeepSeek 失败，已平滑降级为本地模拟:', (err as Error).message);
    return buildMockReview({
      friendName: params.friendName,
      circle: isCasual ? 'SOCIAL' : params.circle,
      userMessages,
      targetChunks: params.targetChunks,
    });
  }
}
