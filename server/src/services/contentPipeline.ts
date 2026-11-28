import type { Chunk, ContentStatus, FocusCircle, Prisma } from '@prisma/client';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { todayCNDate } from '../lib/http.js';
import { extractJsonObject } from './ai/doubao.js';
import { synthesizeSpeech } from './ai/volcSpeech.js';
import { chunkIdFromForm, isValidEnglishPhrase } from './chunkCapture.js';

const MS_PER_DAY = 24 * 3600 * 1000;

const DEFAULT_RSS_FEEDS = [
  'https://feeds.bbci.co.uk/news/business/rss.xml',
  'https://feeds.bbci.co.uk/news/technology/rss.xml',
  'https://feeds.npr.org/1001/rss.xml',
  'https://www.theguardian.com/business/rss',
  'https://hnrss.org/frontpage',
];

export type EvergreenTopic = {
  category: string;
  circle: FocusCircle | null;
  titleHint: string;
};

export const EVERGREEN_TOPICS: EvergreenTopic[] = [
  { category: '外贸实务', circle: 'TRADE', titleHint: 'How to Handle Last-Minute Packaging Changes Calmly' },
  { category: '外贸实务', circle: 'TRADE', titleHint: 'What Experienced Buyers Check During Factory Audits' },
  { category: '外贸实务', circle: 'TRADE', titleHint: 'Smart Ways to Discuss Partial Shipments When Stock Runs Tight' },
  { category: '外贸实务', circle: 'TRADE', titleHint: 'Why Clear Payment Milestones Prevent Trade Disputes' },
  { category: '商业视野', circle: 'TRADE', titleHint: 'Why Small Suppliers Win Big Accounts Through Speed' },
  { category: '商业视野', circle: 'TRADE', titleHint: 'How Trade Shows Turned Into Year-Round WhatsApp Follow-Ups' },
  { category: '商业视野', circle: 'TRADE', titleHint: 'The Hidden Cost of Overpromising on Peak-Season Lead Times' },
  { category: '职场沟通', circle: 'TRADE', titleHint: 'Saying No to Urgent Requests Without Burning Bridges' },
  { category: '职场沟通', circle: 'TRADE', titleHint: 'Running 15-Minute Cross-Timezone Calls That Actually Decide Things' },
  { category: '职场沟通', circle: 'TRADE', titleHint: 'How to Summarize Action Items After a Chaotic Call' },
  { category: '海外生活', circle: 'LIFE', titleHint: 'What to Say When Your Apartment Heating Breaks Mid-Winter' },
  { category: '海外生活', circle: 'LIFE', titleHint: 'Asking for a Room Switch at a Busy Hotel Without Sounding Rude' },
  { category: '海外生活', circle: 'LIFE', titleHint: 'How to Describe Everyday Symptoms Clearly to a Clinic Doctor' },
  { category: '海外生活', circle: 'LIFE', titleHint: 'Splitting Household Bills Fairly With New Roommates' },
  { category: '海外生活', circle: 'LIFE', titleHint: 'Handling Unexpected Foreign Card Blocks While Traveling' },
  { category: '海外生活', circle: 'LIFE', titleHint: 'Talking to Auto Mechanics When Your Car Makes a Strange Noise' },
  { category: '海外生活', circle: 'LIFE', titleHint: 'Checking Baggage Rules and Standby Options at Airport Gates' },
  { category: '日常社交', circle: 'SOCIAL', titleHint: 'How Locals Keep Small Talk Light at Weekend Markets' },
  { category: '日常社交', circle: 'SOCIAL', titleHint: 'Turning Down Friday Drinks Gracefully When You Need Rest' },
  { category: '日常社交', circle: 'SOCIAL', titleHint: 'Sharing Honest Restaurant Reviews Without Sounding Picky' },
  { category: '日常社交', circle: 'SOCIAL', titleHint: 'Why Short Morning Walks Reset Your Focus Better Than Coffee' },
  { category: '科技趋势', circle: 'SOCIAL', titleHint: 'How Voice Notes Replaced Long Texting Among Busy Friends' },
  { category: '科技趋势', circle: null, titleHint: 'Why Simple Tools Outlast Overbuilt Apps in Daily Work' },
  { category: '商业视野', circle: 'TRADE', titleHint: 'Reading Cultural Cues in European vs American Business Emails' },
  { category: '职场沟通', circle: 'TRADE', titleHint: 'Following Up Twice Without Feeling Pushy' },
  { category: '海外生活', circle: 'LIFE', titleHint: 'Navigating Pharmacy Pickups and Prescription Renewals Abroad' },
  { category: '日常社交', circle: 'SOCIAL', titleHint: 'Keeping Long-Distance Friendships Warm With Five-Minute Voice Clips' },
  { category: '科技趋势', circle: null, titleHint: 'Digital Minimalism: Why People Are Silencing Non-Urgent Alerts' },
  { category: '外贸实务', circle: 'TRADE', titleHint: 'How Freight Forwarders Spot Paperwork Errors Before Customs' },
  { category: '海外生活', circle: 'LIFE', titleHint: 'Understanding Lease Renewal Clauses Before Rent Goes Up' },
];

export type RssSeedTopic = {
  title: string;
  summary: string;
  url: string;
  category: string;
  circle: FocusCircle | null;
};

/** 词边界匹配，与前端 ChunkText 高亮正则保持一致 */
export function phraseAppearsInText(text: string, canonicalForm: string): boolean {
  const escaped = canonicalForm.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!escaped) return false;
  return new RegExp(`\\b${escaped}\\b`, 'i').test(text);
}

function escapeRegExp(v: string): string {
  return v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findMatchedChunksInText(text: string, candidates: Chunk[]): Chunk[] {
  return candidates.filter((chunk) => {
    if (phraseAppearsInText(text, chunk.canonicalForm)) return true;
    return chunk.variants.some((v) => {
      const clean = v.trim();
      if (!clean) return false;
      return new RegExp(`\\b${escapeRegExp(clean)}\\b`, 'i').test(text);
    });
  });
}

function countEnglishWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tag: string): string {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(block);
  return match ? decodeXmlEntities(match[1]) : '';
}

function classifyRssTopic(title: string, summary: string): { category: string; circle: FocusCircle | null } {
  const combined = `${title} ${summary}`.toLowerCase();
  if (/(trade|tariff|shipping|supply chain|factory|export|import|market|economy|company|retail|price)/.test(combined)) {
    return { category: '商业视野', circle: 'TRADE' };
  }
  if (/(ai|software|tech|app|chip|startup|robot|cyber|cloud|digital)/.test(combined)) {
    return { category: '科技趋势', circle: 'SOCIAL' };
  }
  if (/(travel|flight|hotel|health|city|housing|rent|food|coffee|weather)/.test(combined)) {
    return { category: '海外生活', circle: 'LIFE' };
  }
  return { category: '商业视野', circle: null };
}

/** 从合规公开 RSS 源拉取近 14 天未用过的热点选题种子（仅作选题启发，不搬运原文） */
export async function fetchRssTopics(limit = 6): Promise<RssSeedTopic[]> {
  const feeds = config.content.rssFeeds.length > 0 ? config.content.rssFeeds : DEFAULT_RSS_FEEDS;
  const twoWeeksAgo = new Date(Date.now() - 14 * MS_PER_DAY);
  const usedRows = await prisma.reading.findMany({
    where: { date: { gte: twoWeeksAgo }, sourceUrl: { not: null } },
    select: { sourceUrl: true, sourceTitle: true },
  });
  const usedUrls = new Set(usedRows.map((r) => r.sourceUrl).filter((u): u is string => Boolean(u)));
  const usedTitles = new Set(usedRows.map((r) => r.sourceTitle?.toLowerCase()).filter(Boolean));

  const collected: RssSeedTopic[] = [];
  for (const feedUrl of feeds) {
    if (collected.length >= limit * 2) break;
    try {
      const res = await fetch(feedUrl, { signal: AbortSignal.timeout(6_000) });
      if (!res.ok) continue;
      const xml = await res.text();
      const blocks = xml.match(/<(?:item|entry)\b[\s\S]*?<\/(?:item|entry)>/gi) ?? [];
      for (const block of blocks.slice(0, 6)) {
        const title = extractTag(block, 'title');
        const linkTag = extractTag(block, 'link');
        const hrefMatch = /<link[^>]+href=["']([^"']+)["']/i.exec(block);
        const url = linkTag || hrefMatch?.[1] || '';
        const summary =
          extractTag(block, 'description') || extractTag(block, 'summary') || '';
        if (!title || title.length < 15 || !url) continue;
        if (usedUrls.has(url) || usedTitles.has(title.toLowerCase())) continue;
        // 避免沉重政治/暴力灾难类主题，保持口语学习轻松实用调性
        if (/(killed|murder|war|missile|shooting|bomb|massacre|election fraud)/i.test(title)) {
          continue;
        }
        const { category, circle } = classifyRssTopic(title, summary);
        collected.push({
          title: title.slice(0, 140),
          summary: summary.slice(0, 260),
          url: url.slice(0, 300),
          category,
          circle,
        });
        usedUrls.add(url);
      }
    } catch {
      // 网络受限或单个 RSS 超时直接跳过，不中断流水线
    }
  }
  return collected.slice(0, limit);
}

async function callContentJsonModel<T>(
  prompt: string,
  temperature = 0.55,
  maxTokens = 1800,
): Promise<{ parsed: T | null; mode: 'live' | 'mock'; error?: string }> {
  const apiKey = config.deepseek.apiKey || config.volcArk.apiKey;
  const baseUrl = config.deepseek.apiKey ? config.deepseek.baseUrl : config.volcArk.baseUrl;
  const model = config.deepseek.apiKey
    ? config.content.genModel || 'deepseek-chat'
    : config.volcArk.modelId;

  if (!apiKey || !model) {
    return { parsed: null, mode: 'mock', error: 'AI_KEY_MISSING' };
  }

  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        response_format: { type: 'json_object' },
        temperature,
        max_tokens: maxTokens,
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { parsed: null, mode: 'live', error: `HTTP ${res.status}: ${errText.slice(0, 120)}` };
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = json.choices?.[0]?.message?.content?.trim() ?? '';
    return { parsed: extractJsonObject<T>(raw), mode: 'live' };
  } catch (err) {
    return { parsed: null, mode: 'live', error: (err as Error).message };
  }
}

async function createJobLog(jobType: string, targetDate?: Date) {
  return prisma.contentJobLog.create({
    data: { jobType, targetDate: targetDate ?? null, status: 'RUNNING' },
  });
}

async function finishJobLog(
  id: string,
  data: {
    status: 'SUCCESS' | 'PARTIAL' | 'SKIPPED' | 'FAILED';
    createdCount: number;
    skippedCount: number;
    failedCount: number;
    summary: string;
    details?: Prisma.InputJsonValue;
  },
) {
  return prisma.contentJobLog.update({
    where: { id },
    data: {
      ...data,
      finishedAt: new Date(),
    },
  });
}

// ============================================================================
// 1) 词块批产（母库扩充 & 圈层水位补货）
// ============================================================================

type RawChunkCandidate = {
  canonicalForm?: string;
  variants?: string[];
  ipa?: string;
  stress?: string;
  zh?: string;
  exampleEn?: string;
  exampleZh?: string;
  category?: string;
  domainTags?: string[];
  circle?: string | null;
};

function validateChunkCandidate(
  c: RawChunkCandidate,
  forcedCircle?: FocusCircle | null,
): {
  id: string;
  canonicalForm: string;
  variants: string[];
  ipa: string;
  stress: string | null;
  zh: string;
  exampleEn: string;
  exampleZh: string | null;
  category: string;
  domainTags: string[];
  circle: FocusCircle | null;
} | null {
  const canonical = (c.canonicalForm ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!isValidEnglishPhrase(canonical) || canonical.split(' ').length < 2) return null;
  const id = chunkIdFromForm(canonical);
  if (!id || id === 'chk_') return null;
  const ipa = (c.ipa ?? '').trim();
  const zh = (c.zh ?? '').trim();
  const exampleEn = (c.exampleEn ?? '').trim();
  if (!ipa.startsWith('/') || !zh || !exampleEn) return null;

  const variants = Array.from(
    new Set(
      (Array.isArray(c.variants) ? c.variants : [])
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 64)
        .map((v) => v.trim()),
    ),
  ).slice(0, 6);

  const hasExactOrVariant =
    phraseAppearsInText(exampleEn, canonical) ||
    variants.some((v) => phraseAppearsInText(exampleEn, v));
  if (!hasExactOrVariant) return null;

  const circle: FocusCircle | null =
    forcedCircle !== undefined
      ? forcedCircle
      : c.circle === 'TRADE' || c.circle === 'LIFE' || c.circle === 'SOCIAL'
        ? c.circle
        : null;

  const category =
    (c.category ?? '').trim() ||
    (circle === 'TRADE' ? '职场外贸' : circle === 'LIFE' ? '日常生活' : circle === 'SOCIAL' ? '日常社交' : '高频通用');

  const domainTags = (Array.isArray(c.domainTags) ? c.domainTags : [])
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    .slice(0, 4);
  if (!domainTags.length) domainTags.push(circle ? circle.toLowerCase() : 'general');

  return {
    id,
    canonicalForm: canonical,
    variants,
    ipa: ipa.slice(0, 80),
    stress: typeof c.stress === 'string' && c.stress.trim() ? c.stress.trim().slice(0, 60) : null,
    zh: zh.slice(0, 60),
    exampleEn,
    exampleZh: typeof c.exampleZh === 'string' && c.exampleZh.trim() ? c.exampleZh.trim() : null,
    category: category.slice(0, 20),
    domainTags,
    circle,
  };
}

export async function generateChunkBatch(options: {
  circle?: FocusCircle | 'ALL';
  count?: number;
  pregenAudio?: boolean;
  publish?: boolean;
} = {}) {
  const count = Math.min(30, Math.max(1, options.count ?? 12));
  const targetCircle = options.circle ?? 'ALL';
  const status: ContentStatus = options.publish === false ? 'DRAFT' : 'PUBLISHED';
  const job = await createJobLog('CHUNK_BATCH');

  try {
    const existing = await prisma.chunk.findMany({ select: { canonicalForm: true } });
    const existingForms = existing.map((e) => e.canonicalForm);
    const existingSet = new Set(existingForms.map((f) => f.toLowerCase()));

    const circleGuide =
      targetCircle === 'TRADE'
        ? 'Focus strictly on B2B foreign trade, pricing, shipping, client follow-up, and workplace communication (circle="TRADE").'
        : targetCircle === 'LIFE'
          ? 'Focus strictly on overseas daily life: housing, clinics, travel, banking, dining, and errands (circle="LIFE").'
          : targetCircle === 'SOCIAL'
            ? 'Focus strictly on casual social chat, coffee meetups, hobbies, weekend plans, and relaxing idioms (circle="SOCIAL").'
            : 'Balance evenly across TRADE (foreign trade/work), LIFE (overseas daily life), SOCIAL (casual friendship), and general (circle=null).';

    const prompt = [
      `Generate ${count} practical, high-frequency spoken English lexical chunks (2-5 words each) for adult Chinese learners.`,
      circleGuide,
      `Do NOT repeat any of these existing chunks: ${existingForms.slice(-80).join(', ')}`,
      'Output strictly ONE JSON object {"items": [...]} where each item has:',
      '- "canonicalForm": lowercase base phrase (2-5 words)',
      '- "variants": 2-4 natural tense/pronoun inflections',
      '- "ipa": standard American IPA inside slashes',
      '- "stress": short syllable stress cue',
      '- "zh": natural concise Chinese meaning',
      '- "exampleEn": ONE conversational sentence (10-22 words) that literally contains canonicalForm or one variant',
      '- "exampleZh": natural Chinese translation of exampleEn',
      '- "category": one of "职场外贸", "日常生活", "日常社交", "高频通用"',
      '- "domainTags": 2-3 lowercase English tags',
      '- "circle": "TRADE" | "LIFE" | "SOCIAL" | null',
    ].join('\n');

    const { parsed, error } = await callContentJsonModel<{ items?: RawChunkCandidate[] }>(
      prompt,
      0.65,
      3200,
    );

    if (!parsed?.items?.length) {
      await finishJobLog(job.id, {
        status: 'FAILED',
        createdCount: 0,
        skippedCount: 0,
        failedCount: count,
        summary: `词块批产失败: ${error ?? 'JSON 为空'}`,
      });
      return { createdCount: 0, skippedCount: 0, failedCount: count, items: [] as Chunk[] };
    }

    const forcedCircle = targetCircle === 'ALL' ? undefined : targetCircle;
    const created: Chunk[] = [];
    let skipped = 0;
    let failed = 0;

    for (const raw of parsed.items) {
      const valid = validateChunkCandidate(raw, forcedCircle);
      if (!valid) {
        failed += 1;
        continue;
      }
      if (existingSet.has(valid.canonicalForm)) {
        skipped += 1;
        continue;
      }
      existingSet.add(valid.canonicalForm);
      const saved = await prisma.chunk.upsert({
        where: { id: valid.id },
        create: {
          ...valid,
          source: 'AI_BATCH',
          status,
        },
        update: {},
      });
      created.push(saved);
    }

    if (options.pregenAudio && created.length > 0) {
      await pregenMissingAudio({ types: ['chunks'], limit: created.length });
    }

    await finishJobLog(job.id, {
      status: created.length > 0 ? 'SUCCESS' : 'PARTIAL',
      createdCount: created.length,
      skippedCount: skipped,
      failedCount: failed,
      summary: `词块批产(${targetCircle})：新增 ${created.length}，去重跳过 ${skipped}，质检拦截 ${failed}`,
    });

    return { createdCount: created.length, skippedCount: skipped, failedCount: failed, items: created };
  } catch (err) {
    await finishJobLog(job.id, {
      status: 'FAILED',
      createdCount: 0,
      skippedCount: 0,
      failedCount: count,
      summary: `词块批产异常: ${(err as Error).message}`,
    });
    throw err;
  }
}

// ============================================================================
// 2) 每日句型按主线续写
// ============================================================================

type RawLessonCandidate = {
  headline?: string;
  meta?: string;
  durationSec?: number;
  en?: string;
  zh?: string;
  skeleton?: string;
  drills?: Array<{ zh?: string; en?: string }>;
};

function validateLessonCandidate(
  raw: RawLessonCandidate,
  assignedChunks: Chunk[],
): {
  headline: string;
  meta: string;
  durationSec: number;
  en: string;
  zh: string;
  skeleton: string;
  drills: Array<{ zh: string; en: string }>;
  matchedChunks: Chunk[];
} | null {
  const headline = (raw.headline ?? '').trim();
  const en = (raw.en ?? '').trim();
  const zh = (raw.zh ?? '').trim();
  const skeleton = (raw.skeleton ?? '').trim();
  if (!headline || !en || !zh || !/\{\{.+?\}\}/.test(skeleton)) return null;

  const drills = (Array.isArray(raw.drills) ? raw.drills : [])
    .filter((d) => typeof d?.zh === 'string' && typeof d?.en === 'string' && d.zh.trim() && d.en.trim())
    .slice(0, 3)
    .map((d) => ({ zh: d.zh!.trim(), en: d.en!.trim() }));
  if (drills.length < 3) return null;

  const matchedChunks = assignedChunks.filter((c) => phraseAppearsInText(en, c.canonicalForm));
  if (matchedChunks.length === 0) return null;

  return {
    headline: headline.slice(0, 120),
    meta: (raw.meta ?? '场景句型 · 0:18').trim().slice(0, 60),
    durationSec: Math.min(35, Math.max(12, Number(raw.durationSec ?? 18) || 18)),
    en,
    zh,
    skeleton: skeleton.slice(0, 140),
    drills,
    matchedChunks,
  };
}

export async function generateSentenceLessons(options: {
  trackId?: string;
  addCount?: number;
  pregenAudio?: boolean;
  publish?: boolean;
} = {}) {
  const addCount = Math.min(4, Math.max(1, options.addCount ?? 1));
  const status: ContentStatus = options.publish === false ? 'DRAFT' : 'PUBLISHED';
  const job = await createJobLog('SENTENCE_LESSONS');

  try {
    const tracks = await prisma.sentenceTrack.findMany({
      where: options.trackId ? { id: options.trackId } : undefined,
      include: {
        friend: true,
        lessons: {
          orderBy: { lessonNo: 'asc' },
          include: { chunks: true },
        },
      },
      orderBy: { sortOrder: 'asc' },
    });

    let createdCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    for (const track of tracks) {
      const usedChunkIds = new Set(track.lessons.flatMap((l) => l.chunks.map((c) => c.chunkId)));
      let nextLessonNo = (track.lessons[track.lessons.length - 1]?.lessonNo ?? 0) + 1;

      for (let i = 0; i < addCount; i++) {
        if (nextLessonNo > 10) {
          skippedCount += 1;
          break;
        }
        const candidates = await prisma.chunk.findMany({
          where: {
            status: 'PUBLISHED',
            id: { notIn: [...usedChunkIds] },
            OR: [{ circle: track.circle }, { circle: null }],
          },
          take: 15,
        });
        const chosen = candidates.slice(0, 3);
        if (chosen.length === 0) {
          skippedCount += 1;
          break;
        }

        const prompt = [
          `Create lesson #${nextLessonNo} for ktalk's spoken sentence track "${track.title}" (circle=${track.circle}, practice friend=${track.friend.name} · ${track.friend.roleLabel}).`,
          `Existing headlines to avoid repeating: ${track.lessons.map((l) => l.headline).join(' | ')}`,
          `You MUST include at least 2 of these exact canonical chunks verbatim in "en": ${chosen.map((c) => `"${c.canonicalForm}" (${c.zh})`).join(', ')}`,
          'Output strictly ONE JSON object:',
          '- "headline": concise Chinese scenario question (18-32 chars)',
          `- "meta": short meta like "${track.friend.name} 场景沟通 · 0:18"`,
          '- "durationSec": integer 15-24',
          '- "en": 20-38 word natural spoken English dialogue reply using the required chunks verbatim',
          '- "zh": natural Chinese translation of en',
          '- "skeleton": semi-fixed sentence pattern with Chinese slots like {{事项}} or {{时间}}',
          '- "drills": array of exactly 3 items [{"zh":"1. ...","en":"..."}, {"zh":"2. ...","en":"..."}, {"zh":"3. ...","en":"..."}]',
        ].join('\n');

        const { parsed } = await callContentJsonModel<RawLessonCandidate>(prompt, 0.55, 1200);
        const valid = parsed ? validateLessonCandidate(parsed, chosen) : null;
        if (!valid) {
          failedCount += 1;
          continue;
        }

        const lesson = await prisma.sentenceLesson.create({
          data: {
            trackId: track.id,
            lessonNo: nextLessonNo,
            headline: valid.headline,
            meta: valid.meta,
            durationSec: valid.durationSec,
            en: valid.en,
            zh: valid.zh,
            skeleton: valid.skeleton,
            drills: valid.drills as Prisma.InputJsonValue,
            status,
            chunks: {
              create: valid.matchedChunks.map((c, idx) => ({ chunkId: c.id, order: idx + 1 })),
            },
          },
        });
        await prisma.sentenceTrack.update({
          where: { id: track.id },
          data: { totalLessons: Math.max(track.totalLessons, nextLessonNo) },
        });
        for (const c of valid.matchedChunks) usedChunkIds.add(c.id);
        nextLessonNo += 1;
        createdCount += 1;

        if (options.pregenAudio) {
          await pregenMissingAudio({ types: ['lessons'], limit: 1, lessonId: lesson.id });
        }
      }
    }

    await finishJobLog(job.id, {
      status: failedCount > 0 && createdCount === 0 ? 'FAILED' : 'SUCCESS',
      createdCount,
      skippedCount,
      failedCount,
      summary: `句型续写完成：新增 ${createdCount} 节，跳过 ${skippedCount}，质检失败 ${failedCount}`,
    });
    return { createdCount, skippedCount, failedCount };
  } catch (err) {
    await finishJobLog(job.id, {
      status: 'FAILED',
      createdCount: 0,
      skippedCount: 0,
      failedCount: addCount,
      summary: `句型续写异常: ${(err as Error).message}`,
    });
    throw err;
  }
}

// ============================================================================
// 3) 每日阅读生成（单篇保鲜 / 轻量补货 + 自动质检闸门）
// ============================================================================

type RawReadingCandidate = {
  category?: string;
  durationMin?: number;
  enTitle?: string;
  zhTitle?: string;
  paragraphs?: Array<{ en?: string; zh?: string }>;
};

function validateReadingCandidate(
  raw: RawReadingCandidate,
  assignedChunks: Chunk[],
  fallbackCategory: string,
): {
  category: string;
  durationMin: number;
  enTitle: string;
  zhTitle: string;
  paragraphs: Array<{ en: string; zh: string }>;
  matchedChunks: Chunk[];
} | null {
  const enTitle = (raw.enTitle ?? '').trim();
  const zhTitle = (raw.zhTitle ?? '').trim();
  if (!enTitle || !zhTitle) return null;

  const paragraphs = (Array.isArray(raw.paragraphs) ? raw.paragraphs : [])
    .filter((p) => typeof p?.en === 'string' && typeof p?.zh === 'string' && p.en.trim() && p.zh.trim())
    .slice(0, 3)
    .map((p) => ({ en: p.en!.trim(), zh: p.zh!.trim() }));
  if (paragraphs.length < 2) return null;

  const fullEnglish = paragraphs.map((p) => p.en).join(' ');
  const wordCount = countEnglishWords(fullEnglish);
  if (wordCount < 65 || wordCount > 320) return null;

  const matchedChunks = findMatchedChunksInText(fullEnglish, assignedChunks);
  if (matchedChunks.length === 0) return null;

  return {
    category: (raw.category ?? fallbackCategory).trim().slice(0, 20) || fallbackCategory,
    durationMin: Math.min(4, Math.max(2, Number(raw.durationMin ?? 3) || 3)),
    enTitle: enTitle.slice(0, 140),
    zhTitle: zhTitle.slice(0, 120),
    paragraphs,
    matchedChunks,
  };
}

async function pickChunksForReading(circle: FocusCircle | null, limit = 3): Promise<Chunk[]> {
  const chunks = await prisma.chunk.findMany({
    where: {
      status: 'PUBLISHED',
      ...(circle ? { OR: [{ circle }, { circle: null }] } : {}),
    },
    include: { _count: { select: { readingLinks: true } } },
    take: 80,
  });
  chunks.sort((a, b) => a._count.readingLinks - b._count.readingLinks || Math.random() - 0.5);
  return chunks.slice(0, limit);
}

export async function generateDailyReadingsForDate(
  targetDate: Date,
  options: {
    count?: number;
    useRss?: boolean;
    rssRatio?: number;
    publish?: boolean;
    pregenAudio?: boolean;
  } = {},
) {
  const count = Math.min(10, Math.max(1, options.count ?? config.content.dailyFreshReadings));
  const useRss = options.useRss ?? true;
  const status: ContentStatus = options.publish === false ? 'DRAFT' : 'PUBLISHED';
  const job = await createJobLog('DAILY_READINGS', targetDate);

  try {
    const [existingToday, recentReadings] = await Promise.all([
      prisma.reading.findMany({
        where: { date: targetDate },
        orderBy: { order: 'asc' },
        select: { order: true, enTitle: true },
      }),
      prisma.reading.findMany({
        orderBy: [{ date: 'desc' }, { order: 'desc' }],
        take: 40,
        select: { enTitle: true, zhTitle: true },
      }),
    ]);

    const recentTitleSet = new Set(recentReadings.map((r) => r.enTitle.toLowerCase()));
    let nextOrder = (existingToday[existingToday.length - 1]?.order ?? 0) + 1;

    const rssBudget = useRss
      ? Math.max(count === 1 ? 1 : 0, Math.round(count * (options.rssRatio ?? 0.5)))
      : 0;
    const rssSeeds = rssBudget > 0 ? await fetchRssTopics(rssBudget + 2) : [];

    const evergreenPool = EVERGREEN_TOPICS.filter(
      (t) => !recentTitleSet.has(t.titleHint.toLowerCase()),
    );

    const createdIds: string[] = [];
    let failedCount = 0;

    for (let i = 0; i < count; i++) {
      const rssSeed = i < rssBudget ? rssSeeds[i] : undefined;
      const evergreenSeed =
        evergreenPool[(i + existingToday.length) % Math.max(1, evergreenPool.length)] ??
        EVERGREEN_TOPICS[i % EVERGREEN_TOPICS.length];

      const topicCircle = rssSeed ? rssSeed.circle : evergreenSeed.circle;
      const topicCategory = rssSeed ? rssSeed.category : evergreenSeed.category;
      const sourceType = rssSeed ? 'NEWS_REWRITE' : 'AI_EVERGREEN';
      const assignedChunks = await pickChunksForReading(topicCircle, 3);
      if (assignedChunks.length === 0) {
        failedCount += 1;
        continue;
      }

      const buildPrompt = (strictRetry = false) =>
        [
          'Write a concise, natural spoken-English bilingual mini-reading (CEFR B1-B2) for adult learners in ktalk.',
          rssSeed
            ? `Inspired by this real-world news topic (REWRITE completely in warm, practical spoken style; NEVER copy source phrasing): "${rssSeed.title}" — Context: ${rssSeed.summary}`
            : `Topic angle: "${evergreenSeed.titleHint}" (Category: ${evergreenSeed.category})`,
          `Required target phrases (include at least 2 VERBATIM in the English paragraphs using exact spelling): ${assignedChunks.map((c) => `"${c.canonicalForm}" (${c.zh})`).join(', ')}`,
          strictRetry
            ? 'IMPORTANT: Your previous draft missed required target phrases or length bounds. Keep total English body strictly between 85 and 180 words and copy at least 2 target phrases verbatim.'
            : '',
          'Output strictly ONE JSON object:',
          `- "category": "${topicCategory}"`,
          '- "durationMin": integer 2 or 3',
          '- "enTitle": crisp English title (5-10 words)',
          '- "zhTitle": natural Chinese title',
          '- "paragraphs": array of 2 or 3 items [{"en":"...","zh":"..."}] with total English words 85-180',
        ]
          .filter(Boolean)
          .join('\n');

      let validated = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const { parsed } = await callContentJsonModel<RawReadingCandidate>(
          buildPrompt(attempt === 1),
          0.55,
          1400,
        );
        const check = parsed ? validateReadingCandidate(parsed, assignedChunks, topicCategory) : null;
        if (check && !recentTitleSet.has(check.enTitle.toLowerCase())) {
          validated = check;
          break;
        }
      }

      if (!validated) {
        failedCount += 1;
        continue;
      }

      recentTitleSet.add(validated.enTitle.toLowerCase());
      const orderNum = nextOrder++;
      const created = await prisma.reading.create({
        data: {
          date: targetDate,
          order: orderNum,
          num: String(orderNum).padStart(2, '0'),
          category: validated.category,
          durationMin: validated.durationMin,
          enTitle: validated.enTitle,
          zhTitle: validated.zhTitle,
          paragraphs: validated.paragraphs as Prisma.InputJsonValue,
          status,
          sourceType,
          sourceTitle: rssSeed?.title ?? null,
          sourceUrl: rssSeed?.url ?? null,
          circle: topicCircle,
          chunks: {
            create: validated.matchedChunks.map((c) => ({ chunkId: c.id })),
          },
        },
      });
      createdIds.push(created.id);
    }

    if (options.pregenAudio && createdIds.length > 0) {
      await pregenMissingAudio({ types: ['readings'], limit: createdIds.length });
    }

    await finishJobLog(job.id, {
      status: createdIds.length > 0 ? (failedCount > 0 ? 'PARTIAL' : 'SUCCESS') : 'FAILED',
      createdCount: createdIds.length,
      skippedCount: 0,
      failedCount,
      summary: `阅读生成(${targetDate.toISOString().slice(0, 10)})：新增 ${createdIds.length} 篇，质检失败 ${failedCount}`,
    });

    return { createdCount: createdIds.length, failedCount, createdIds };
  } catch (err) {
    await finishJobLog(job.id, {
      status: 'FAILED',
      createdCount: 0,
      skippedCount: 0,
      failedCount: count,
      summary: `阅读生成异常: ${(err as Error).message}`,
    });
    throw err;
  }
}

// ============================================================================
// 4) 够用就好 · 按水位按需补货引擎（Waterline Replenishment）
// ============================================================================

export async function replenishContentByWaterline(options: {
  targetDate?: Date;
  pregenAudio?: boolean;
  publish?: boolean;
} = {}) {
  const targetDate = options.targetDate ?? todayCNDate();
  const publish = options.publish ?? config.content.autoPublish;
  const pregenAudio = options.pregenAudio ?? config.content.pregenAudio;
  const job = await createJobLog('WATERLINE_REPLENISH', targetDate);

  const actions: string[] = [];
  let totalCreated = 0;
  let totalSkipped = 0;
  let totalFailed = 0;

  try {
    // 1. 当日保鲜 1 篇热点改写（代替每天硬产 10 篇）
    const freshQuota = config.content.dailyFreshReadings;
    if (freshQuota > 0) {
      const existingFreshToday = await prisma.reading.count({
        where: {
          date: targetDate,
          status: { in: ['PUBLISHED', 'DRAFT'] },
          sourceType: { in: ['NEWS_REWRITE', 'AI_EVERGREEN'] },
        },
      });
      if (existingFreshToday < freshQuota) {
        const res = await generateDailyReadingsForDate(targetDate, {
          count: freshQuota - existingFreshToday,
          useRss: true,
          rssRatio: 1,
          publish,
          pregenAudio: false,
        });
        totalCreated += res.createdCount;
        totalFailed += res.failedCount;
        actions.push(`当日保鲜阅读 +${res.createdCount} 篇`);
      } else {
        totalSkipped += 1;
        actions.push('当日保鲜阅读已有，跳过');
      }
    }

    // 2. 阅读库存水位检查：活跃用户平均剩余未读 < readingWaterline(12) 才补产 3 篇常青文章
    const sevenDaysAgo = new Date(Date.now() - 7 * MS_PER_DAY);
    const activeUsers = await prisma.user.findMany({
      where: { updatedAt: { gte: sevenDaysAgo } },
      select: { id: true, focusCircle: true },
      take: 25,
    });
    const probeUsers =
      activeUsers.length > 0
        ? activeUsers
        : await prisma.user.findMany({ select: { id: true, focusCircle: true }, take: 5 });

    const totalPublishedReadings = await prisma.reading.count({ where: { status: 'PUBLISHED' } });
    let minUnreadReadings = totalPublishedReadings;
    if (probeUsers.length > 0) {
      const counts = await Promise.all(
        probeUsers.map(async (u) => {
          const readCount = await prisma.userReading.count({
            where: { userId: u.id, reading: { status: 'PUBLISHED' } },
          });
          return Math.max(0, totalPublishedReadings - readCount);
        }),
      );
      minUnreadReadings = Math.min(...counts);
    }

    if (minUnreadReadings < config.content.readingWaterline) {
      const res = await generateDailyReadingsForDate(targetDate, {
        count: 3,
        useRss: false,
        publish,
        pregenAudio: false,
      });
      totalCreated += res.createdCount;
      totalFailed += res.failedCount;
      actions.push(`阅读余量(${minUnreadReadings}<${config.content.readingWaterline}) 触发补货 +${res.createdCount} 篇`);
    } else {
      totalSkipped += 1;
      actions.push(`阅读余量充足(${minUnreadReadings}>=${config.content.readingWaterline})，跳过`);
    }

    // 3. 词块库存水位检查：活跃用户主攻圈层未学词块 < chunkWaterline(24) 才补 12 词
    const activeCircles = Array.from(
      new Set(probeUsers.map((u) => u.focusCircle)),
    );
    for (const circle of activeCircles) {
      const totalCircleChunks = await prisma.chunk.count({
        where: { status: 'PUBLISHED', OR: [{ circle }, { circle: null }] },
      });
      let minUnseen = totalCircleChunks;
      const circleUsers = probeUsers.filter((u) => u.focusCircle === circle);
      if (circleUsers.length > 0) {
        const unseenCounts = await Promise.all(
          circleUsers.map(async (u) => {
            const seen = await prisma.userChunk.count({
              where: {
                userId: u.id,
                uiState: { in: ['RESERVE', 'MASTERED'] },
                chunk: { status: 'PUBLISHED', OR: [{ circle }, { circle: null }] },
              },
            });
            return Math.max(0, totalCircleChunks - seen);
          }),
        );
        minUnseen = Math.min(...unseenCounts);
      }
      if (minUnseen < config.content.chunkWaterline) {
        const res = await generateChunkBatch({
          circle,
          count: 12,
          publish,
          pregenAudio: false,
        });
        totalCreated += res.createdCount;
        totalFailed += res.failedCount;
        actions.push(`${circle}词块余量(${minUnseen}<${config.content.chunkWaterline}) 补货 +${res.createdCount}`);
      } else {
        totalSkipped += 1;
      }
    }

    // 4. 句型主线按需续写：用户已学到当前主线最后一节时才续写下一节（上限 10 节）
    const userTracks = await prisma.userTrack.findMany({
      where: { isActive: true },
      include: {
        track: {
          include: {
            lessons: { where: { status: 'PUBLISHED' }, select: { lessonNo: true } },
          },
        },
      },
      take: 30,
    });
    const tracksNeedingNext = new Set<string>();
    for (const ut of userTracks) {
      const maxNo = ut.track.lessons.reduce((m, l) => Math.max(m, l.lessonNo), 0);
      if (ut.currentLessonNo >= maxNo && maxNo < 10) {
        tracksNeedingNext.add(ut.trackId);
      }
    }
    for (const trackId of tracksNeedingNext) {
      const res = await generateSentenceLessons({
        trackId,
        addCount: 1,
        publish,
        pregenAudio: false,
      });
      totalCreated += res.createdCount;
      totalFailed += res.failedCount;
      actions.push(`句型主线(${trackId})续写 +${res.createdCount} 节`);
    }

    // 5. 为新产出但无音频的内容统一做一次轻量音频预生成
    if (pregenAudio && totalCreated > 0) {
      const audioRes = await pregenMissingAudio({ limit: 30 });
      actions.push(`音频预生成 ${audioRes.generated}/${audioRes.scanned}`);
    }

    const summary = actions.join('；') || '库存充足，无需补货';
    await finishJobLog(job.id, {
      status: totalFailed > 0 && totalCreated === 0 ? 'PARTIAL' : 'SUCCESS',
      createdCount: totalCreated,
      skippedCount: totalSkipped,
      failedCount: totalFailed,
      summary,
      details: { actions, minUnreadReadings } as Prisma.InputJsonValue,
    });

    return {
      createdCount: totalCreated,
      skippedCount: totalSkipped,
      failedCount: totalFailed,
      summary,
      actions,
    };
  } catch (err) {
    await finishJobLog(job.id, {
      status: 'FAILED',
      createdCount: totalCreated,
      skippedCount: totalSkipped,
      failedCount: totalFailed + 1,
      summary: `水位补货异常: ${(err as Error).message}`,
    });
    throw err;
  }
}

// ============================================================================
// 5) 音频离线预生成（复用百炼 Qwen TTS，替换失效旧脚本）
// ============================================================================

export async function pregenMissingAudio(options: {
  types?: Array<'chunks' | 'lessons' | 'readings'>;
  limit?: number;
  dry?: boolean;
  lessonId?: string;
} = {}) {
  const types = options.types ?? ['chunks', 'lessons', 'readings'];
  const limit = Math.min(200, Math.max(1, options.limit ?? 30));
  let scanned = 0;
  let generated = 0;
  let failed = 0;

  if (types.includes('chunks') && scanned < limit) {
    const chunks = await prisma.chunk.findMany({
      where: { status: 'PUBLISHED', audioUrl: null },
      take: limit - scanned,
    });
    for (const c of chunks) {
      scanned += 1;
      if (options.dry) continue;
      const tts = await synthesizeSpeech({
        text: c.canonicalForm,
        encoding: 'mp3',
        timeoutMs: 20_000,
      });
      if (tts.audioUrl && !tts.mockAudio) {
        await prisma.chunk.update({ where: { id: c.id }, data: { audioUrl: tts.audioUrl } });
        generated += 1;
      } else {
        failed += 1;
      }
    }
  }

  if (types.includes('lessons') && scanned < limit) {
    const lessons = await prisma.sentenceLesson.findMany({
      where: {
        status: 'PUBLISHED',
        audioUrl: null,
        ...(options.lessonId ? { id: options.lessonId } : {}),
      },
      include: { track: { include: { friend: true } } },
      take: limit - scanned,
    });
    for (const l of lessons) {
      scanned += 1;
      if (options.dry) continue;
      const friend = l.track.friend;
      const tts = await synthesizeSpeech({
        text: l.en,
        voicePreset: friend.voicePreset,
        accent: friend.accent,
        gender: friend.gender,
        encoding: 'mp3',
        timeoutMs: 25_000,
      });
      if (tts.audioUrl && !tts.mockAudio) {
        await prisma.sentenceLesson.update({ where: { id: l.id }, data: { audioUrl: tts.audioUrl } });
        generated += 1;
      } else {
        failed += 1;
      }
    }
  }

  if (types.includes('readings') && scanned < limit) {
    const readings = await prisma.reading.findMany({
      where: { status: 'PUBLISHED', audioUrl: null },
      orderBy: [{ date: 'desc' }, { order: 'asc' }],
      take: limit - scanned,
    });
    for (const r of readings) {
      scanned += 1;
      if (options.dry) continue;
      const paras = Array.isArray(r.paragraphs) ? (r.paragraphs as Array<{ en: string }>) : [];
      const fullText = [r.enTitle, ...paras.map((p) => p.en)].join('. ').trim();
      const tts = await synthesizeSpeech({
        text: fullText,
        accent: r.circle === 'LIFE' ? 'UK' : 'US',
        encoding: 'mp3',
        timeoutMs: 25_000,
      });
      if (tts.audioUrl && !tts.mockAudio) {
        await prisma.reading.update({ where: { id: r.id }, data: { audioUrl: tts.audioUrl } });
        generated += 1;
      } else {
        failed += 1;
      }
    }
  }

  return { scanned, generated, failed, dry: Boolean(options.dry) };
}
