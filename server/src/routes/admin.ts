import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { prisma } from '../db.js';
import { HttpError, parseOrThrow, todayCNDate } from '../lib/http.js';
import {
  generateChunkBatch,
  generateDailyReadingsForDate,
  generateSentenceLessons,
  pregenMissingAudio,
  replenishContentByWaterline,
} from '../services/contentPipeline.js';

function requireAdmin(req: FastifyRequest) {
  const expected = config.content.adminToken;
  if (!expected) return;
  const header = req.headers['x-admin-token'];
  const actual = Array.isArray(header) ? header[0] : header;
  if (actual !== expected) {
    throw new HttpError(401, 'UNAUTHORIZED', '需要有效的 x-admin-token 管理密钥');
  }
}

export async function adminRoutes(app: FastifyInstance) {
  /** 内容运营总览：词块/句型/阅读存量、音频覆盖率、活跃用户最低余量水位及最近任务日志 */
  app.get('/api/admin/content/overview', async (req) => {
    requireAdmin(req);

    const [
      chunksByCircle,
      chunkAudioDone,
      chunkTotal,
      trackCount,
      lessonTotal,
      lessonAudioDone,
      readingsBySource,
      readingTotal,
      readingAudioDone,
      recentLogs,
      activeUsers,
    ] = await Promise.all([
      prisma.chunk.groupBy({ by: ['circle', 'status'], _count: true }),
      prisma.chunk.count({ where: { status: 'PUBLISHED', audioUrl: { not: null } } }),
      prisma.chunk.count({ where: { status: 'PUBLISHED' } }),
      prisma.sentenceTrack.count(),
      prisma.sentenceLesson.count({ where: { status: 'PUBLISHED' } }),
      prisma.sentenceLesson.count({ where: { status: 'PUBLISHED', audioUrl: { not: null } } }),
      prisma.reading.groupBy({ by: ['sourceType', 'status'], _count: true }),
      prisma.reading.count({ where: { status: 'PUBLISHED' } }),
      prisma.reading.count({ where: { status: 'PUBLISHED', audioUrl: { not: null } } }),
      prisma.contentJobLog.findMany({ orderBy: { startedAt: 'desc' }, take: 15 }),
      prisma.user.findMany({ select: { id: true, focusCircle: true }, take: 10 }),
    ]);

    const unreadSamples = await Promise.all(
      activeUsers.map(async (u) => {
        const readCount = await prisma.userReading.count({
          where: { userId: u.id, reading: { status: 'PUBLISHED' } },
        });
        return Math.max(0, readingTotal - readCount);
      }),
    );

    return {
      waterlineConfig: {
        dailyReadingSize: config.content.dailyReadingSize,
        dailyReadingMaxSize: config.content.dailyReadingMaxSize,
        dailyFreshReadings: config.content.dailyFreshReadings,
        readingWaterline: config.content.readingWaterline,
        chunkWaterline: config.content.chunkWaterline,
      },
      chunks: {
        published: chunkTotal,
        audioDone: chunkAudioDone,
        byCircle: chunksByCircle,
      },
      sentences: {
        tracks: trackCount,
        publishedLessons: lessonTotal,
        audioDone: lessonAudioDone,
      },
      readings: {
        published: readingTotal,
        audioDone: readingAudioDone,
        minUserUnread: unreadSamples.length ? Math.min(...unreadSamples) : readingTotal,
        bySource: readingsBySource,
      },
      recentLogs,
    };
  });

  app.post('/api/admin/content/replenish', async (req) => {
    requireAdmin(req);
    const body = parseOrThrow(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        pregenAudio: z.boolean().optional(),
        publish: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    const targetDate = body.date ? new Date(`${body.date}T00:00:00Z`) : todayCNDate();
    return replenishContentByWaterline({
      targetDate,
      pregenAudio: body.pregenAudio,
      publish: body.publish,
    });
  });

  app.post('/api/admin/content/generate/chunks', async (req) => {
    requireAdmin(req);
    const body = parseOrThrow(
      z.object({
        circle: z.enum(['ALL', 'TRADE', 'LIFE', 'SOCIAL']).optional(),
        count: z.number().int().min(1).max(30).optional(),
        pregenAudio: z.boolean().optional(),
        publish: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    return generateChunkBatch(body);
  });

  app.post('/api/admin/content/generate/sentences', async (req) => {
    requireAdmin(req);
    const body = parseOrThrow(
      z.object({
        trackId: z.string().min(1).optional(),
        addCount: z.number().int().min(1).max(4).optional(),
        pregenAudio: z.boolean().optional(),
        publish: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    return generateSentenceLessons(body);
  });

  app.post('/api/admin/content/generate/readings', async (req) => {
    requireAdmin(req);
    const body = parseOrThrow(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        count: z.number().int().min(1).max(10).optional(),
        useRss: z.boolean().optional(),
        publish: z.boolean().optional(),
        pregenAudio: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    const targetDate = body.date ? new Date(`${body.date}T00:00:00Z`) : todayCNDate();
    return generateDailyReadingsForDate(targetDate, body);
  });

  app.post('/api/admin/content/audio/pregen', async (req) => {
    requireAdmin(req);
    const body = parseOrThrow(
      z.object({
        types: z.array(z.enum(['chunks', 'lessons', 'readings'])).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        dry: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    return pregenMissingAudio(body);
  });

  app.patch('/api/admin/content/:kind/:id/status', async (req) => {
    requireAdmin(req);
    const { kind, id } = parseOrThrow(
      z.object({ kind: z.enum(['chunk', 'lesson', 'reading']), id: z.string().min(1) }),
      req.params,
    );
    const { status } = parseOrThrow(
      z.object({ status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']) }),
      req.body ?? {},
    );

    if (kind === 'chunk') {
      return { item: await prisma.chunk.update({ where: { id }, data: { status } }) };
    }
    if (kind === 'lesson') {
      return { item: await prisma.sentenceLesson.update({ where: { id }, data: { status } }) };
    }
    return { item: await prisma.reading.update({ where: { id }, data: { status } }) };
  });
}
