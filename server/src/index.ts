import Fastify from 'fastify';
import cors from '@fastify/cors';
import { ZodError } from 'zod';
import { aiModeStatus, config, keyStatus } from './config.js';
import { prisma, redis } from './db.js';
import { HttpError } from './lib/http.js';
import { adminRoutes } from './routes/admin.js';
import { chatRoutes } from './routes/chat.js';
import { chunkRoutes } from './routes/chunks.js';
import { dailyRoutes } from './routes/daily.js';
import { friendRoutes } from './routes/friends.js';
import { speechRoutes } from './routes/speech.js';
import { userRoutes } from './routes/user.js';
import { deliverDueProactiveMessages } from './services/chat.js';
import { evaluateDirectorOutreach } from './services/director.js';
import { startContentScheduler } from './services/scheduler.js';

const app = Fastify({
  logger: { level: 'info' },
  bodyLimit: 15 * 1024 * 1024, // 支持语音 base64 上传
});

await app.register(cors, { origin: true });

app.setErrorHandler((err, _req, reply) => {
  if (err instanceof HttpError) {
    return reply.status(err.statusCode).send({
      ok: false,
      error: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
  }
  if (err instanceof ZodError) {
    return reply.status(400).send({
      ok: false,
      error: 'VALIDATION_ERROR',
      message: err.issues[0]?.message ?? '请求参数不合法',
    });
  }
  const fastifyErr = err as { statusCode?: number; message?: string };
  const statusCode =
    typeof fastifyErr.statusCode === 'number' && fastifyErr.statusCode >= 400
      ? fastifyErr.statusCode
      : 500;
  app.log.error(err);
  return reply.status(statusCode).send({
    ok: false,
    error: statusCode >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST',
    message: statusCode >= 500 ? '服务端开小差了，请稍后重试' : fastifyErr.message ?? '请求错误',
  });
});

/** 健康检查：数据库、Redis、密钥填写情况与 AI 实时/模拟状态 */
app.get('/health', async () => {
  let database = false;
  let cache = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    database = true;
  } catch {}
  try {
    if (redis.status !== 'ready') await redis.connect();
    cache = (await redis.ping()) === 'PONG';
  } catch {}
  return {
    ok: database && cache,
    database,
    redis: cache,
    keys: keyStatus(),
    aiMode: aiModeStatus(),
  };
});

await app.register(userRoutes);
await app.register(friendRoutes);
await app.register(dailyRoutes);
await app.register(chunkRoutes);
await app.register(chatRoutes);
await app.register(speechRoutes);
await app.register(adminRoutes);

const PROACTIVE_POLL_MS = 5 * 60 * 1000;

async function runProactiveSweep() {
  try {
    const now = new Date();
    const dueRows = await prisma.proactiveMessage.findMany({
      where: { status: 'SCHEDULED', scheduledAt: { lte: now } },
      select: { userId: true },
      distinct: ['userId'],
      take: 20,
    });
    for (const row of dueRows) {
      await deliverDueProactiveMessages(row.userId, { now }).catch(() => undefined);
    }

    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 3600 * 1000);
    const activeUsers = await prisma.user.findMany({
      where: { updatedAt: { gte: sevenDaysAgo } },
      select: { id: true },
      take: 20,
    });
    for (const u of activeUsers) {
      const hasUpcoming = await prisma.proactiveMessage.count({
        where: { userId: u.id, status: 'SCHEDULED', scheduledAt: { gt: now } },
      });
      if (hasUpcoming === 0) {
        await evaluateDirectorOutreach(u.id, now).catch(() => undefined);
      }
    }
  } catch (err) {
    app.log.warn({ err }, '主动来信后台巡检异常');
  }
}

const proactiveTimer = setInterval(() => {
  void runProactiveSweep();
}, PROACTIVE_POLL_MS);
const stopContentScheduler = startContentScheduler(app.log);

const close = async () => {
  clearInterval(proactiveTimer);
  stopContentScheduler();
  await app.close();
  await prisma.$disconnect();
  redis.disconnect();
  process.exit(0);
};
process.on('SIGINT', close);
process.on('SIGTERM', close);

await app.listen({ port: config.port, host: process.env.KTALK_HOST?.trim() || '0.0.0.0' });
console.log(`\n✅ ktalk 服务端已启动：http://localhost:${config.port}/health\n`);
