/**
 * 内容生产与水位补货 CLI
 * 用法：
 *   npm run content:waterline -- [--audio] [--draft]
 *   npm run content:chunks -- [--circle=ALL|TRADE|LIFE|SOCIAL] [--count=12] [--audio]
 *   npm run content:sentences -- [--track=trade] [--add=1] [--audio]
 *   npm run content:readings -- [--date=YYYY-MM-DD] [--count=3] [--rss=true|false] [--draft] [--audio]
 */
import type { FocusCircle } from '@prisma/client';
import { prisma } from '../src/db.js';
import { todayCNDate } from '../src/lib/http.js';
import {
  generateChunkBatch,
  generateDailyReadingsForDate,
  generateSentenceLessons,
  replenishContentByWaterline,
} from '../src/services/contentPipeline.js';

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

async function main() {
  const command = process.argv[2] ?? 'waterline';
  const pregenAudio = hasFlag('audio');
  const publish = !hasFlag('draft');

  if (command === 'waterline') {
    const dateStr = argValue('date');
    const targetDate = dateStr ? new Date(`${dateStr}T00:00:00Z`) : todayCNDate();
    const res = await replenishContentByWaterline({ targetDate, pregenAudio, publish });
    console.log('\n💧 水位补货结果：', res.summary, '\n');
    return;
  }

  if (command === 'chunks') {
    const rawCircle = (argValue('circle') ?? 'ALL').toUpperCase();
    const circle: FocusCircle | 'ALL' =
      rawCircle === 'TRADE' || rawCircle === 'LIFE' || rawCircle === 'SOCIAL' ? rawCircle : 'ALL';
    const count = Number(argValue('count') ?? 12) || 12;
    const res = await generateChunkBatch({ circle, count, pregenAudio, publish });
    console.log(`\n📦 词块批产(${circle})：新增 ${res.createdCount}，跳过 ${res.skippedCount}，失败 ${res.failedCount}\n`);
    return;
  }

  if (command === 'sentences') {
    const trackId = argValue('track');
    const addCount = Number(argValue('add') ?? argValue('per-track') ?? 1) || 1;
    const res = await generateSentenceLessons({ trackId, addCount, pregenAudio, publish });
    console.log(`\n🗣️ 句型续写：新增 ${res.createdCount} 节，跳过 ${res.skippedCount}，失败 ${res.failedCount}\n`);
    return;
  }

  if (command === 'readings') {
    const dateStr = argValue('date');
    const targetDate = dateStr ? new Date(`${dateStr}T00:00:00Z`) : todayCNDate();
    const count = Number(argValue('count') ?? 3) || 3;
    const useRss = argValue('rss') !== 'false';
    const res = await generateDailyReadingsForDate(targetDate, {
      count,
      useRss,
      publish,
      pregenAudio,
    });
    console.log(`\n📖 阅读生成(${targetDate.toISOString().slice(0, 10)})：新增 ${res.createdCount} 篇，失败 ${res.failedCount}\n`);
    return;
  }

  console.error(`未知子命令: ${command}（支持 waterline | chunks | sentences | readings）`);
  process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error('❌ 执行失败：', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
