import type { FastifyBaseLogger } from 'fastify';
import { config } from '../config.js';
import { prisma, redis } from '../db.js';
import { getLocalMinutesInTz, toDateStringInTz, todayCNDate } from '../lib/http.js';
import { replenishContentByWaterline } from './contentPipeline.js';

let sweepInFlight = false;

async function acquireDailyLock(dateKey: string): Promise<boolean> {
  const key = `ktalk:cron:waterline:${dateKey}`;
  try {
    if (redis.status === 'wait') await redis.connect();
    if (redis.status === 'ready') {
      const res = await redis.set(key, new Date().toISOString(), 'EX', 60 * 60 * 20, 'NX');
      return res === 'OK';
    }
  } catch {
    // Redis 不可用时退化为数据库当日日志判重
  }
  const existingLog = await prisma.contentJobLog.findFirst({
    where: {
      jobType: 'WATERLINE_REPLENISH',
      targetDate: todayCNDate(),
      status: { in: ['SUCCESS', 'PARTIAL'] },
    },
    select: { id: true },
  });
  return !existingLog;
}

/**
 * 每日定时内容巡检：
 * 1) 到点（默认北京时间凌晨 03:00）或当天尚未执行过时，跑一次「够用就好」水位补货；
 * 2) 若当日余量充足，只产 1 篇保鲜短文甚至直接跳过，零浪费。
 */
export async function runDailyContentSweep(logger?: FastifyBaseLogger) {
  if (!config.content.cronEnabled || sweepInFlight) return null;
  sweepInFlight = true;
  try {
    const now = new Date();
    const todayKey = toDateStringInTz(now, 'Asia/Shanghai');
    const localHour = Math.floor(getLocalMinutesInTz(now, 'Asia/Shanghai') / 60);
    const targetDate = todayCNDate(now);

    const hasRunToday = await prisma.contentJobLog.findFirst({
      where: {
        jobType: 'WATERLINE_REPLENISH',
        targetDate,
        status: { in: ['SUCCESS', 'PARTIAL'] },
      },
      select: { id: true },
    });

    if (hasRunToday && localHour < config.content.cronHourCN) {
      return null;
    }
    if (hasRunToday) {
      return null;
    }

    const locked = await acquireDailyLock(todayKey);
    if (!locked) return null;

    const result = await replenishContentByWaterline({
      targetDate,
      pregenAudio: config.content.pregenAudio,
      publish: config.content.autoPublish,
    });
    logger?.info({ todayKey, result }, '每日内容水位巡检完成');
    return result;
  } catch (err) {
    logger?.warn({ err }, '每日内容水位巡检异常');
    return null;
  } finally {
    sweepInFlight = false;
  }
}

export function startContentScheduler(logger?: FastifyBaseLogger) {
  if (!config.content.cronEnabled) return () => {};
  const startupTimer = setTimeout(() => {
    void runDailyContentSweep(logger);
  }, 15_000);
  const intervalTimer = setInterval(() => {
    void runDailyContentSweep(logger);
  }, 30 * 60 * 1000);

  return () => {
    clearTimeout(startupTimer);
    clearInterval(intervalTimer);
  };
}
