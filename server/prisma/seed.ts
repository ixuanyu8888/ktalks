/**
 * 开聊口语 · 初始数据一键导入脚本
 * 运行：在 server 目录执行 `npm run db:seed`（可重复运行，不会产生重复数据）
 */
import { PrismaClient, Prisma } from '@prisma/client';
import {
  DAILY_WORDS, FRIEND_OPTION_CHUNKS, SENTENCE_EXTRA_CHUNKS, STARTER_EXTRA_CHUNKS,
  TRACKS, READINGS, chunkId, type ChunkSeed,
} from './seed-data/content.js';
import { EXTRA_CHUNKS, EXTRA_TRACKS, type LessonSeed } from './seed-data/expanded-content.js';
import { FRIENDS, EVA, TEMP_CONTACTS, CIRCLE_STARTERS, buildSystemPrompt, voicePresetFor } from './seed-data/friends.js';

const prisma = new PrismaClient();
const initialReadings = READINGS;

function readingCircleForCategory(category: string): 'TRADE' | 'LIFE' | 'SOCIAL' | null {
  if (category.includes('外贸') || category.includes('商业') || category.includes('职场')) return 'TRADE';
  if (category.includes('生活')) return 'LIFE';
  if (category.includes('社交')) return 'SOCIAL';
  return null;
}

/** 以北京时间计算「今天」，作为每日内容日期 */
function todayCN(): Date {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return new Date(`${s}T00:00:00Z`);
}

async function upsertChunk(db: Prisma.TransactionClient, c: ChunkSeed) {
  const id = chunkId(c.canonicalForm);
  const data = {
    canonicalForm: c.canonicalForm, variants: c.variants, ipa: c.ipa, stress: c.stress ?? null, zh: c.zh,
    exampleEn: c.exampleEn ?? null, exampleZh: c.exampleZh ?? null, category: c.category ?? null,
    domainTags: c.domainTags, circle: c.circle ?? null,
  };
  await db.chunk.upsert({ where: { id }, create: { id, ...data }, update: data });
}

async function seed(db: Prisma.TransactionClient) {
  const date = todayCN();
  console.log(`\n📦 开始导入初始数据（每日内容日期：${date.toISOString().slice(0, 10)}）\n`);

  // 1) 短语字典 ------------------------------------------------------------
  const readingChunks: ChunkSeed[] = initialReadings.flatMap((r) =>
    r.phrases.map((p) => ({ canonicalForm: p.canonicalForm, ipa: p.ipa, zh: p.zh, variants: p.variants, domainTags: p.domainTags, category: '阅读精选' })),
  );
  const allChunks = [
    ...DAILY_WORDS,
    ...SENTENCE_EXTRA_CHUNKS,
    ...STARTER_EXTRA_CHUNKS,
    ...FRIEND_OPTION_CHUNKS,
    ...EXTRA_CHUNKS,
    ...readingChunks,
  ];
  const uniqueChunks = new Map<string, ChunkSeed>();
  for (const c of allChunks) {
    const id = chunkId(c.canonicalForm);
    const prev = uniqueChunks.get(id);
    if (!prev) {
      uniqueChunks.set(id, c);
    } else {
      uniqueChunks.set(id, {
        ...c,
        ...prev,
        exampleEn: prev.exampleEn ?? c.exampleEn,
        exampleZh: prev.exampleZh ?? c.exampleZh,
        stress: prev.stress ?? c.stress,
        circle: prev.circle ?? c.circle,
        variants: Array.from(new Set([...(prev.variants ?? []), ...(c.variants ?? [])])),
        domainTags: Array.from(new Set([...(prev.domainTags ?? []), ...(c.domainTags ?? [])])),
      });
    }
  }
  for (const c of uniqueChunks.values()) await upsertChunk(db, c);
  console.log(`  ✓ 短语字典：${uniqueChunks.size} 个`);

  // 2) 角色：Eva + 30 位好友 + 临时联系人 -------------------------------------
  const everyone = [EVA, ...FRIENDS, ...TEMP_CONTACTS];
  const voices = voicePresetFor(everyone);
  for (let i = 0; i < everyone.length; i++) {
    const f = everyone[i];
    const data = {
      kind: f.kind, name: f.name, initial: f.initial, roleLabel: f.roleLabel, circle: f.circle, accent: f.accent, gender: f.gender,
      personality: f.personality, topics: f.topics, domainTags: f.domainTags, city: f.city ?? null, bio: f.bio,
      voicePreset: voices[f.id], systemPrompt: buildSystemPrompt(f),
      openerEn: f.openerEn, openerZh: f.openerZh, openerSec: f.openerSec,
      interactionMode: f.interactionMode,
      defaultSceneBrief: f.defaultSceneBrief ? (f.defaultSceneBrief as Prisma.InputJsonValue) : Prisma.JsonNull,
      starterOptions: f.options.length ? (f.options.map((o) => ({ ...o, chunkId: o.chunk ? chunkId(o.chunk) : null })) as Prisma.InputJsonValue) : Prisma.JsonNull,
      sortOrder: f.kind === 'TEACHER' ? 0 : f.kind === 'TEMP' ? 100 + i : i,
    };
    await db.friend.upsert({ where: { id: f.id }, create: { id: f.id, ...data }, update: data });
  }
  const us = FRIENDS.filter((f) => f.accent === 'US').length;
  const uk = FRIENDS.filter((f) => f.accent === 'UK').length;
  console.log(`  ✓ 好友：${FRIENDS.length} 位（美音 ${us} / 英音 ${uk}）+ Eva + 临时联系人 ${TEMP_CONTACTS.length} 位`);

  // 3) 首聊现成短语 -----------------------------------------------------------
  for (const s of CIRCLE_STARTERS) {
    const data = { chunkId: chunkId(s.chunk), friendId: s.friendId, hintZh: s.hintZh };
    await db.circleStarter.upsert({ where: { circle: s.circle }, create: { circle: s.circle, ...data }, update: data });
  }
  console.log(`  ✓ 首聊现成短语：${CIRCLE_STARTERS.length} 个圈层`);

  // 4) 每日单词 ---------------------------------------------------------------
  for (const [index, word] of DAILY_WORDS.entries()) {
    const order = index + 1;
    await db.dailyWord.upsert({
      where: { date_order: { date, order } },
      create: { date, order, chunkId: chunkId(word.canonicalForm) },
      update: {},
    });
  }
  console.log(`  ✓ 每日单词：${DAILY_WORDS.length} 个`);

  // 5) 每日句型（合并基础主线 + 扩充多节主线） ---------------------------------
  const mergedTracks = new Map<
    string,
    { id: string; title: string; circle: 'TRADE' | 'LIFE' | 'SOCIAL'; friendId: string; lessons: LessonSeed[] }
  >();
  for (const t of TRACKS) {
    mergedTracks.set(t.id, {
      id: t.id,
      title: t.title,
      circle: t.circle,
      friendId: t.friendId,
      lessons: [t.lesson],
    });
  }
  for (const et of EXTRA_TRACKS) {
    const existing = mergedTracks.get(et.id);
    if (!existing) {
      mergedTracks.set(et.id, { ...et, lessons: [...et.lessons] });
    } else {
      const byNo = new Map<number, LessonSeed>();
      for (const l of existing.lessons) byNo.set(l.lessonNo, l);
      for (const l of et.lessons) {
        if (!byNo.has(l.lessonNo)) byNo.set(l.lessonNo, l);
      }
      existing.lessons = [...byNo.values()].sort((a, b) => a.lessonNo - b.lessonNo);
    }
  }

  let totalLessonCount = 0;
  const trackList = [...mergedTracks.values()];
  for (let i = 0; i < trackList.length; i++) {
    const t = trackList[i];
    const tData = {
      title: t.title,
      circle: t.circle,
      friendId: t.friendId,
      totalLessons: t.lessons.length,
      sortOrder: i,
    };
    await db.sentenceTrack.upsert({ where: { id: t.id }, create: { id: t.id, ...tData }, update: tData });
    for (const l of t.lessons) {
      totalLessonCount += 1;
      const lData = {
        headline: l.headline,
        meta: l.meta,
        durationSec: l.durationSec,
        en: l.en,
        zh: l.zh,
        skeleton: l.skeleton,
        drills: l.drills as Prisma.InputJsonValue,
        status: 'PUBLISHED' as const,
      };
      const lesson = await db.sentenceLesson.upsert({
        where: { trackId_lessonNo: { trackId: t.id, lessonNo: l.lessonNo } },
        create: { trackId: t.id, lessonNo: l.lessonNo, ...lData },
        update: lData,
      });
      await db.sentenceLessonChunk.deleteMany({ where: { lessonId: lesson.id } });
      await db.sentenceLessonChunk.createMany({
        data: l.chunks.map((c, idx) => ({ lessonId: lesson.id, chunkId: chunkId(c), order: idx + 1 })),
      });
    }
  }
  console.log(`  ✓ 每日句型：${trackList.length} 条主线 / ${totalLessonCount} 节`);

  // 6) 每日阅读（全量 10 篇基础库，供每日 3 篇按需轮换） -------------------------
  for (const r of initialReadings) {
    const circle = readingCircleForCategory(r.category);
    await db.reading.upsert({
      where: { date_order: { date, order: r.order } },
      create: {
        date, order: r.order, num: r.num, category: r.category, durationMin: r.durationMin,
        enTitle: r.enTitle, zhTitle: r.zhTitle, paragraphs: r.paragraphs,
        circle, sourceType: 'CURATED', status: 'PUBLISHED',
        chunks: { create: r.phrases.map((p) => ({ chunkId: chunkId(p.canonicalForm) })) },
      },
      update: {
        circle,
        sourceType: 'CURATED',
        status: 'PUBLISHED',
      },
    });
  }
  console.log(`  ✓ 每日阅读：${initialReadings.length} 篇`);

  // 7) 内测邀请码 + 体验账号（对应原型初始状态）-------------------------------
  const invite = await db.inviteCode.upsert({
    where: { code: 'KTALK2026' }, create: { code: 'KTALK2026', note: '内测通用邀请码', maxUses: 100 }, update: {},
  });
  const demo = await db.user.upsert({
    where: { id: 'demo_user' },
    create: { id: 'demo_user', nickname: '内测体验账号', focusCircle: 'TRADE', inviteCodeId: invite.id },
    update: {},
  });
  const now = new Date();
  for (const c of ['push back the schedule', 'keep you posted']) {
    const id = chunkId(c);
    await db.userChunk.upsert({
      where: { userId_chunkId: { userId: demo.id, chunkId: id } },
      create: { userId: demo.id, chunkId: id, uiState: 'RESERVE', memoryState: 'RESERVE', exposureCount: 1, sourceType: 'SENTENCE', sourceLabel: '每日句型 · 外贸交期与协商', firstSeenAt: now, reservedAt: now },
      update: {},
    });
  }
  await db.userTrack.upsert({
    where: { userId_trackId: { userId: demo.id, trackId: 'trade' } },
    create: { userId: demo.id, trackId: 'trade', isActive: true, currentLessonNo: 2 },
    update: {},
  });
  console.log('  ✓ 内测邀请码 KTALK2026 + 体验账号（生词笔记初始 2 个储备短语）');
}

prisma.$transaction(seed, { timeout: 30_000 })
  .then(() => console.log('\n🎉 初始数据导入完成！\n'))
  .catch((e) => { console.error('❌ 导入失败：', e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
