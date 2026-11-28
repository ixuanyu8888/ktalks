import type { FastifyInstance } from 'fastify';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { requireUser, resolveUserId } from '../lib/auth.js';
import { HttpError, parseOrThrow } from '../lib/http.js';
import { synthesizeSpeech, transcribeAudio } from '../services/ai/volcSpeech.js';

const STATIC_AUDIO_DIR = path.resolve(import.meta.dirname, '../../static/audio');

const AsrBodySchema = z.object({
  audioBase64: z.string().optional(),
  format: z.enum(['wav', 'mp3', 'm4a', 'pcm', 'ogg']).optional(),
  sampleRate: z.number().int().min(8000).max(48000).optional(),
  mockHintText: z.string().max(500).optional(),
  friendId: z.string().optional(),
});

const TtsBodySchema = z.object({
  text: z.string().trim().min(1).max(1000),
  friendId: z.string().optional(),
  voicePreset: z.string().optional(),
  accent: z.enum(['US', 'UK']).optional(),
  gender: z.enum(['MALE', 'FEMALE']).optional(),
  speechRate: z.number().min(0.5).max(2.0).optional(),
  encoding: z.enum(['mp3', 'wav']).optional(),
});

export async function speechRoutes(app: FastifyInstance) {
  /** 火山引擎 ASR 语音转文字接口（未填密钥自动返回逼真本地模拟文本） */
  app.post('/api/speech/asr', async (req) => {
    const body = parseOrThrow(AsrBodySchema, req.body ?? {});
    const userId = resolveUserId(req);
    await requireUser(userId);

    return transcribeAudio(body);
  });

  /** 百炼 Qwen 在线语音合成。未配置百炼时返回模拟时长和音色。 */
  app.post('/api/speech/tts', async (req) => {
    const body = parseOrThrow(TtsBodySchema, req.body ?? {});
    const userId = resolveUserId(req);
    await requireUser(userId);

    return synthesizeSpeech(body);
  });

  /** 安全读取本地预生成/运行时缓存的静态音频文件 */
  app.get('/static/audio/:filename', async (req, reply) => {
    const { filename } = parseOrThrow(
      z.object({ filename: z.string().min(1).max(120) }),
      req.params,
    );
    const safeName = path.basename(filename);
    if (safeName !== filename || !/\.(mp3|wav|m4a)$/i.test(safeName)) {
      throw new HttpError(400, 'INVALID_FILENAME', '非法的音频文件名');
    }

    let buf: Buffer;
    try {
      buf = await readFile(path.join(STATIC_AUDIO_DIR, safeName));
    } catch {
      throw new HttpError(404, 'AUDIO_NOT_FOUND', '音频文件不存在');
    }

    const ext = path.extname(safeName).toLowerCase();
    const mime = ext === '.wav' ? 'audio/wav' : ext === '.m4a' ? 'audio/mp4' : 'audio/mpeg';
    reply.header('Content-Type', mime);
    reply.header('Cache-Control', 'public, max-age=86400');
    reply.header('Accept-Ranges', 'bytes');

    // AVPlayer probes remote audio with byte-range requests.
    const range = req.method === 'GET' && !req.headers['if-range']
      ? req.headers.range?.match(/^bytes=(\d*)-(\d*)$/i)
      : null;
    if (!range || (!range[1] && !range[2])) return reply.send(buf);

    const start = range[1] ? Number(range[1]) : Math.max(0, buf.length - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), buf.length - 1) : buf.length - 1;
    if (start > end) {
      return reply.code(416).header('Content-Range', 'bytes */' + buf.length).send();
    }
    return reply
      .code(206)
      .header('Content-Range', 'bytes ' + start + '-' + end + '/' + buf.length)
      .send(buf.subarray(start, end + 1));
  });
}
