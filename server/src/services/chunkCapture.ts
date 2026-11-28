import type { Chunk, FocusCircle } from '@prisma/client';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { extractJsonObject } from './ai/doubao.js';
import { synthesizeSpeech } from './ai/volcSpeech.js';

export function chunkIdFromForm(canonical: string): string {
  return (
    'chk_' +
    canonical
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
  );
}

function normalizePhrase(raw: string): string {
  return raw
    .trim()
    .replace(/^["'“”‘’`([{]+|["'“”‘’)\]}.,!?;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isValidEnglishPhrase(phrase: string): boolean {
  if (!phrase || phrase.length < 2 || phrase.length > 60) return false;
  if (/[\u4e00-\u9fff]/.test(phrase)) return false;
  if (!/[a-zA-Z]/.test(phrase)) return false;
  const words = phrase.split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 6;
}

type GeneratedChunkMeta = {
  canonicalForm?: string;
  variants?: string[];
  ipa?: string;
  stress?: string | null;
  zh?: string;
  exampleEn?: string | null;
  exampleZh?: string | null;
  category?: string | null;
  domainTags?: string[];
  circle?: FocusCircle | null;
};

async function generateChunkMetadata(params: {
  phrase: string;
  circle?: FocusCircle | null;
  sentenceEn?: string;
}): Promise<GeneratedChunkMeta | null> {
  const apiKey = config.deepseek.apiKey || config.volcArk.apiKey;
  const baseUrl = config.deepseek.apiKey ? config.deepseek.baseUrl : config.volcArk.baseUrl;
  const model = config.deepseek.apiKey
    ? config.content.genModel || 'deepseek-chat'
    : config.volcArk.modelId;

  if (!apiKey || !model) return null;

  const prompt = [
    `Generate structured English spoken-chunk dictionary metadata for: "${params.phrase}".`,
    params.sentenceEn ? `Context sentence: "${params.sentenceEn}"` : '',
    params.circle ? `Preferred circle hint: ${params.circle}` : '',
    'Output strictly ONE JSON object (no markdown fences) with:',
    '- "canonicalForm": clean lowercase English base phrase (2-5 words if multi-word)',
    '- "variants": string[] of 1-5 inflected/pronoun variants (must include canonicalForm or inflections)',
    '- "ipa": standard American IPA enclosed in slashes, e.g. "/tʌtʃ ən ɡoʊ/"',
    '- "stress": optional short stress hint like "TUTCH · en · GOH"',
    '- "zh": concise, natural Chinese spoken meaning (4-18 chars)',
    '- "exampleEn": ONE natural spoken English sentence (10-20 words) that literally uses canonicalForm',
    '- "exampleZh": natural Chinese translation of exampleEn',
    '- "category": one of "职场外贸", "日常生活", "日常社交", "高频通用"',
    '- "domainTags": 2-3 lowercase English tags (e.g. ["general", "negotiation"])',
    '- "circle": one of "TRADE", "LIFE", "SOCIAL", or null if general',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const endpoint = baseUrl.endsWith('/v1')
      ? `${baseUrl}/chat/completions`
      : `${baseUrl}/chat/completions`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        response_format: { type: 'json_object' },
        temperature: 0.3,
        max_tokens: 500,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = json.choices?.[0]?.message?.content?.trim() ?? '';
    return extractJsonObject<GeneratedChunkMeta>(raw);
  } catch {
    return null;
  }
}

function normalizeCircle(value: unknown, fallback?: FocusCircle | null): FocusCircle | null {
  if (value === 'TRADE' || value === 'LIFE' || value === 'SOCIAL') return value;
  return fallback ?? null;
}

function categoryForCircle(circle: FocusCircle | null): string {
  if (circle === 'TRADE') return '职场外贸';
  if (circle === 'LIFE') return '日常生活';
  if (circle === 'SOCIAL') return '日常社交';
  return '高频通用';
}

/**
 * 动态词块入库：
 * 先查字典（id / canonicalForm / variants），命中则直接复用；
 * 未命中且为合法英文短语时，自动补全音标/释义/例句写入 Chunk 表并异步合成音频。
 */
export async function ensureChunkInDictionary(
  rawPhrase: string,
  options: {
    circle?: FocusCircle | null;
    sentenceEn?: string;
    source?: string;
    allowCreate?: boolean;
  } = {},
): Promise<{ chunk: Chunk; created: boolean } | null> {
  const normalized = normalizePhrase(rawPhrase);
  if (!normalized) return null;

  const candidateId = chunkIdFromForm(normalized);
  const exact = await prisma.chunk.findFirst({
    where: {
      OR: [
        { id: candidateId },
        { canonicalForm: { equals: normalized, mode: 'insensitive' } },
        { variants: { has: normalized } },
        { variants: { has: normalized.toLowerCase() } },
      ],
    },
  });
  if (exact) {
    return { chunk: exact, created: false };
  }

  if (options.allowCreate === false || !isValidEnglishPhrase(normalized)) {
    return null;
  }

  const aiMeta = await generateChunkMetadata({
    phrase: normalized,
    circle: options.circle,
    sentenceEn: options.sentenceEn,
  });

  const canonicalForm =
    aiMeta?.canonicalForm && isValidEnglishPhrase(normalizePhrase(aiMeta.canonicalForm))
      ? normalizePhrase(aiMeta.canonicalForm)
      : normalized.toLowerCase();

  const finalId = chunkIdFromForm(canonicalForm);
  if (!finalId || finalId === 'chk_') return null;

  const existingByCanonical = await prisma.chunk.findFirst({
    where: {
      OR: [{ id: finalId }, { canonicalForm: { equals: canonicalForm, mode: 'insensitive' } }],
    },
  });
  if (existingByCanonical) {
    return { chunk: existingByCanonical, created: false };
  }

  const circle = normalizeCircle(aiMeta?.circle, options.circle);
  const variantsSet = new Set<string>([normalized.toLowerCase()]);
  if (Array.isArray(aiMeta?.variants)) {
    for (const v of aiMeta.variants) {
      if (typeof v === 'string' && v.trim() && v.trim().length <= 64) {
        variantsSet.add(v.trim());
      }
    }
  }
  variantsSet.delete(canonicalForm);

  const domainTags =
    Array.isArray(aiMeta?.domainTags) && aiMeta.domainTags.length > 0
      ? aiMeta.domainTags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 5)
      : [circle ? circle.toLowerCase() : 'general'];

  const zh =
    typeof aiMeta?.zh === 'string' && aiMeta.zh.trim()
      ? aiMeta.zh.trim().slice(0, 60)
      : '高频实用地道表达';
  const ipa =
    typeof aiMeta?.ipa === 'string' && aiMeta.ipa.trim()
      ? aiMeta.ipa.trim().slice(0, 80)
      : '/…/';
  const exampleEn =
    typeof aiMeta?.exampleEn === 'string' && aiMeta.exampleEn.trim()
      ? aiMeta.exampleEn.trim()
      : options.sentenceEn?.trim() || `We can use "${canonicalForm}" naturally in daily conversation.`;
  const exampleZh =
    typeof aiMeta?.exampleZh === 'string' && aiMeta.exampleZh.trim()
      ? aiMeta.exampleZh.trim()
      : null;

  const created = await prisma.chunk.upsert({
    where: { id: finalId },
    create: {
      id: finalId,
      canonicalForm,
      variants: [...variantsSet].slice(0, 8),
      ipa,
      stress: typeof aiMeta?.stress === 'string' && aiMeta.stress.trim() ? aiMeta.stress.trim().slice(0, 60) : null,
      zh,
      exampleEn,
      exampleZh,
      category:
        typeof aiMeta?.category === 'string' && aiMeta.category.trim()
          ? aiMeta.category.trim().slice(0, 20)
          : categoryForCircle(circle),
      domainTags,
      circle,
      source: options.source ?? 'USER_LOOKUP',
      status: 'PUBLISHED',
    },
    update: {},
  });

  // 异步生成并回填标准发音音频，不阻塞当前响应
  void synthesizeSpeech({ text: created.canonicalForm, encoding: 'mp3', timeoutMs: 12_000 })
    .then(async (tts) => {
      if (tts.audioUrl) {
        await prisma.chunk.update({
          where: { id: created.id },
          data: { audioUrl: tts.audioUrl },
        });
      }
    })
    .catch(() => undefined);

  return { chunk: created, created: true };
}
