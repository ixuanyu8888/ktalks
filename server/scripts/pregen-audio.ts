/**
 * 静态学习音频预生成脚本（百炼 Qwen TTS + 本地静态缓存 / CDN）
 * 用法：
 *   npm run audio:pregen                       —— 正式补全缺失音频（默认最多 30 条）
 *   npm run audio:pregen -- --dry              —— 只统计待生成条数，不调接口
 *   npm run audio:pregen -- --limit=50         —— 指定本次上限
 *   npm run audio:pregen -- --only=readings    —— 只生成 chunks | lessons | readings
 */
import { qwenRealtimeReady } from '../src/config.js';
import { prisma } from '../src/db.js';
import { pregenMissingAudio } from '../src/services/contentPipeline.js';

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

async function main() {
  const dry = process.argv.includes('--dry') || !qwenRealtimeReady();
  const limit = Number(argValue('limit') ?? 30) || 30;
  const only = argValue('only');
  const types: Array<'chunks' | 'lessons' | 'readings'> =
    only === 'chunks' || only === 'lessons' || only === 'readings'
      ? [only]
      : ['chunks', 'lessons', 'readings'];

  if (!qwenRealtimeReady()) {
    console.log('⚠️ 尚未配置百炼 Qwen TTS（DASHSCOPE_API_KEY / DASHSCOPE_WORKSPACE_ID），本次仅统计待生成数量。');
  }

  const res = await pregenMissingAudio({ types, limit, dry });
  console.log(
    `\n🎧 音频预生成${res.dry ? '（dry 模式）' : ''}：扫描 ${res.scanned} 条，成功 ${res.generated} 条，失败 ${res.failed} 条\n`,
  );
}

main()
  .catch((err) => {
    console.error('❌ 音频预生成异常：', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
