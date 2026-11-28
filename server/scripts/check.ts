/** 一键自检：数据库、Redis、初始数据数量、音频覆盖率、密钥填写情况 */
import { keyStatus } from '../src/config.js';
import { prisma, redis } from '../src/db.js';

async function main() {
  const lines: string[] = [];
  let ok = true;
  try { await prisma.$queryRaw`SELECT 1`; lines.push('✅ 数据库 PostgreSQL：连接正常'); } catch (e) { ok = false; lines.push('❌ 数据库连接失败：' + (e as Error).message); }
  try { await redis.connect(); lines.push(`✅ 缓存 Redis：${await redis.ping()}`); } catch (e) { ok = false; lines.push('❌ Redis 连接失败：' + (e as Error).message); }

  if (ok) {
    const [friends, us, uk, eva, temp, chunks, chunkAudio, tracks, lessons, readings, readingAudio, latestJob] = await Promise.all([
      prisma.friend.count({ where: { kind: 'FRIEND' } }),
      prisma.friend.count({ where: { kind: 'FRIEND', accent: 'US' } }),
      prisma.friend.count({ where: { kind: 'FRIEND', accent: 'UK' } }),
      prisma.friend.count({ where: { kind: 'TEACHER' } }),
      prisma.friend.count({ where: { kind: 'TEMP' } }),
      prisma.chunk.count({ where: { status: 'PUBLISHED' } }),
      prisma.chunk.count({ where: { status: 'PUBLISHED', audioUrl: { not: null } } }),
      prisma.sentenceTrack.count(),
      prisma.sentenceLesson.count({ where: { status: 'PUBLISHED' } }),
      prisma.reading.count({ where: { status: 'PUBLISHED' } }),
      prisma.reading.count({ where: { status: 'PUBLISHED', audioUrl: { not: null } } }),
      prisma.contentJobLog.findFirst({ orderBy: { startedAt: 'desc' } }),
    ]);
    const byCircle = await prisma.friend.groupBy({ by: ['circle'], where: { kind: 'FRIEND' }, _count: true });
    lines.push(`✅ 好友 ${friends} 位（美音 ${us} / 英音 ${uk}）· Eva ${eva} · 临时联系人 ${temp}`);
    lines.push('   分组：' + byCircle.map((g) => `${g.circle}=${g._count}`).join('  '));
    lines.push(`✅ 短语母库 ${chunks}（音频 ${chunkAudio}）· 句型主线 ${tracks}（${lessons} 节）· 阅读库 ${readings}（音频 ${readingAudio}）`);
    if (latestJob) {
      lines.push(`✅ 最近内容任务：[${latestJob.jobType}] ${latestJob.status} · ${latestJob.summary ?? ''}`);
    }
    if (friends !== 30 || us !== 20 || uk !== 10 || chunks < 36 || lessons < 3 || readings < 5) ok = false;
  }
  const keys = keyStatus();
  lines.push('🔑 密钥填写情况：' + Object.entries(keys).map(([k, v]) => `${k} ${v ? '✓' : '未填'}`).join('  '));
  console.log('\n' + lines.join('\n') + '\n');
  console.log(ok ? '🎉 自检通过' : '⚠️ 自检发现问题，请查看上面的 ❌');
  process.exitCode = ok ? 0 : 1;
}

main().finally(async () => { await prisma.$disconnect(); redis.disconnect(); });
