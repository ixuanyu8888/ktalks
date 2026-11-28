import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Accent, Gender } from '@prisma/client';
import { config, qwenRealtimeReady } from '../../config.js';
import {
  encodeQwenMp3, QWEN_REALTIME_MODEL, synthesizeQwenPcm, wrapQwenWav,
} from './qwenRealtime.js';
import { QWEN_TTS_MODEL, synthesizeQwenFile } from './qwenTts.js';
import { resolveQwenVoice } from './voices.js';

const STATIC_AUDIO_DIR = path.resolve(import.meta.dirname, '../../../static/audio');

function isSpeechLive(): boolean {
  return Boolean(config.volcSpeech.appId && config.volcSpeech.accessToken);
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

export type AsrResult = {
  mode: 'live' | 'mock';
  text: string;
  confidence: number;
  durationSec: number;
  latencyMs: number;
};

export type TtsResult = {
  mode: 'live' | 'mock';
  audioUrl: string | null;
  audioBase64?: string;
  mockAudio: boolean;
  durationSec: number;
  voiceType: string;
  accent: Accent;
  speechRate: number;
  text: string;
};

const MOCK_ASR_SAMPLES: Record<string, string> = {
  alex: 'Sorry, raw material arrived late, so could we push back the schedule by three days?',
  hannah: 'Thanks for checking, the heater works now and I will keep you posted.',
  sam: 'Morning! Count me in, let us catch up over coffee in ten minutes.',
  leo: 'Checking the final carton count now, we will not cut it close.',
  megan: 'Thank you! Would it be possible to get a late check-out tomorrow?',
};

/**
 * 火山引擎 ASR 语音转文字封装（带本地模拟兜底）
 * 当 .env 未填写 VOLC_SPEECH_APP_ID / VOLC_SPEECH_ACCESS_TOKEN 时自动走 mock。
 */
export async function transcribeAudio(params: {
  audioBase64?: string;
  format?: 'wav' | 'mp3' | 'm4a' | 'pcm' | 'ogg';
  sampleRate?: number;
  mockHintText?: string;
  friendId?: string;
}): Promise<AsrResult> {
  const startedAt = Date.now();
  const hinted = params.mockHintText?.trim();

  if (!isSpeechLive()) {
    const text =
      hinted ||
      (params.friendId && MOCK_ASR_SAMPLES[params.friendId]) ||
      'Could we push back the schedule by two days? I will keep you posted.';
    return {
      mode: 'mock',
      text,
      confidence: 0.96,
      durationSec: Math.max(2, Math.round(text.split(/\s+/).length / 2.4)),
      latencyMs: Date.now() - startedAt,
    };
  }

  const audioBase64 = params.audioBase64?.replace(/^data:[^;]+;base64,/, '').trim();
  if (!audioBase64) {
    const fallback = hinted || 'Hello, let us touch base on the schedule today.';
    return {
      mode: 'mock',
      text: fallback,
      confidence: 0.9,
      durationSec: 3,
      latencyMs: Date.now() - startedAt,
    };
  }

  try {
    const res = await fetch('https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-App-Key': config.volcSpeech.appId,
        'X-Api-Access-Key': config.volcSpeech.accessToken,
        'X-Api-Resource-Id': config.volcSpeech.asrResourceId,
        'X-Api-Request-Id': randomUUID(),
        'X-Api-Sequence': '-1',
      },
      body: JSON.stringify({
        user: { uid: 'ktalk_user' },
        audio: {
          data: audioBase64,
          format: params.format ?? 'm4a',
          rate: params.sampleRate ?? 16000,
          bits: 16,
          channel: 1,
        },
        request: {
          model_name: 'bigmodel',
          enable_itn: true,
          enable_punc: true,
        },
      }),
      signal: AbortSignal.timeout(12_000),
    });

    if (!res.ok) {
      throw new Error(`Volc ASR HTTP ${res.status}`);
    }
    const statusCode = res.headers.get('X-Api-Status-Code');
    if (statusCode && statusCode !== '20000000') {
      throw new Error(`Volc ASR status ${statusCode}`);
    }

    const json = (await res.json()) as {
      result?: { text?: string };
      resp?: { text?: string };
      text?: string;
    };
    const recognized = (json.result?.text ?? json.resp?.text ?? json.text ?? '').trim();

    if (!recognized) {
      throw new Error('Volc ASR returned empty text');
    }

    return {
      mode: 'live',
      text: recognized,
      confidence: 0.97,
      durationSec: Math.max(2, Math.round(recognized.split(/\s+/).length / 2.4)),
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    console.warn('[volcSpeech.transcribeAudio] 调用火山 ASR 失败，已平滑降级为本地模拟:', (err as Error).message);
    const fallback =
      hinted ||
      (params.friendId && MOCK_ASR_SAMPLES[params.friendId]) ||
      'Could we push back the schedule by two days?';
    return {
      mode: 'mock',
      text: fallback,
      confidence: 0.85,
      durationSec: Math.max(2, Math.round(fallback.split(/\s+/).length / 2.4)),
      latencyMs: Date.now() - startedAt,
    };
  }
}

function buildTtsProviders(params: {
  cleanText: string;
  friendId?: string | null;
  voicePreset?: string | null;
  accent?: Accent;
  gender?: Gender;
  speechRate: number;
  encoding: 'mp3' | 'wav';
  timeoutMs: number;
}) {
  const { cleanText, speechRate, encoding, timeoutMs } = params;
  const { accent, customTtsVoice, ttsVoice, ttsPitch, ttsRate, voiceType } = resolveQwenVoice(params);
  const wordCount = cleanText ? cleanText.split(/\s+/).length : 4;
  const durationSec = Math.max(2, Math.round(wordCount / 2.5));
  const primaryVoice = customTtsVoice ?? ttsVoice;
  const metadata = { durationSec, voiceType: primaryVoice, accent, speechRate, text: cleanText };

  const providerSpecs: Array<{
    model: string;
    voice: string;
    cacheTag: string;
    synthesize: () => Promise<Buffer>;
  }> = [];

  if (customTtsVoice) {
    providerSpecs.push({
      model: QWEN_TTS_MODEL,
      voice: customTtsVoice,
      cacheTag: '',
      synthesize: () => synthesizeQwenFile(cleanText, customTtsVoice, encoding, { timeoutMs }),
    });
  }

  providerSpecs.push({
    model: QWEN_TTS_MODEL,
    voice: ttsVoice,
    cacheTag: ttsPitch !== undefined ? 'p' + ttsPitch : '',
    synthesize: () =>
      synthesizeQwenFile(
        cleanText,
        ttsVoice,
        encoding,
        ttsPitch !== undefined ? { pitch: ttsPitch, rate: ttsRate, timeoutMs } : { timeoutMs },
      ),
  });

  providerSpecs.push({
    model: QWEN_REALTIME_MODEL,
    voice: voiceType,
    cacheTag: '',
    synthesize: async () => {
      const pcm = await synthesizeQwenPcm(cleanText, voiceType, accent, Math.min(timeoutMs, 10_000));
      return encoding === 'mp3' ? encodeQwenMp3(pcm) : wrapQwenWav(pcm);
    },
  });

  const cdnBase = config.content.audioCdnBaseUrl;
  const makeLiveResult = (voice: string, ext: 'mp3' | 'wav', hash: string) => {
    const filename = 'tts_' + hash + '.' + ext;
    const relativePath = '/static/audio/' + filename;
    const live: TtsResult = {
      ...metadata,
      voiceType: voice,
      mode: 'live',
      audioUrl: cdnBase ? `${cdnBase}${relativePath}` : relativePath,
      mockAudio: false,
    };
    return { targetPath: path.join(STATIC_AUDIO_DIR, filename), live };
  };

  const providers = providerSpecs.map((provider) => {
    const keyParts = provider.cacheTag
      ? [provider.model, provider.voice, provider.cacheTag, accent, encoding, cleanText]
      : [provider.model, provider.voice, accent, encoding, cleanText];
    const cacheKey = JSON.stringify(keyParts);
    const hash = createHash('sha1').update(cacheKey).digest('hex').slice(0, 16);
    const primary = makeLiveResult(provider.voice, encoding, hash);
    const altExt: 'mp3' | 'wav' = encoding === 'mp3' ? 'wav' : 'mp3';
    const altKeyParts = provider.cacheTag
      ? [provider.model, provider.voice, provider.cacheTag, accent, altExt, cleanText]
      : [provider.model, provider.voice, accent, altExt, cleanText];
    const altHash = createHash('sha1').update(JSON.stringify(altKeyParts)).digest('hex').slice(0, 16);
    const alt = makeLiveResult(provider.voice, altExt, altHash);
    return { ...provider, ...primary, altTargetPath: alt.targetPath, altLive: alt.live };
  });

  return { metadata, providers };
}

export async function getCachedSpeechUrl(params: {
  text: string;
  friendId?: string | null;
  voicePreset?: string | null;
  accent?: Accent;
  gender?: Gender;
  encoding?: 'mp3' | 'wav';
}): Promise<string | null> {
  const cleanText = params.text.trim();
  if (!cleanText) return null;
  const { providers } = buildTtsProviders({
    cleanText,
    friendId: params.friendId,
    voicePreset: params.voicePreset,
    accent: params.accent,
    gender: params.gender,
    speechRate: 1.0,
    encoding: params.encoding ?? 'mp3',
    timeoutMs: 8_000,
  });
  for (const provider of providers) {
    if (await fileExists(provider.targetPath)) return provider.live.audioUrl;
    if (await fileExists(provider.altTargetPath)) return provider.altLive.audioUrl;
  }
  return null;
}

/** 合成完成后以现有静态音频地址提供播放。 */
export async function synthesizeSpeech(params: {
  text: string;
  friendId?: string | null;
  voicePreset?: string | null;
  accent?: Accent;
  gender?: Gender;
  speechRate?: number;
  encoding?: 'mp3' | 'wav';
  timeoutMs?: number;
}): Promise<TtsResult> {
  const cleanText = params.text.trim();
  const speechRate = Math.min(2.0, Math.max(0.5, Number((params.speechRate ?? 1.0).toFixed(2))));
  // Qwen audio runs at its native rate; the App applies the user's playback rate.
  const encoding = params.encoding ?? 'mp3';
  const timeoutMs = params.timeoutMs ?? 8_000;
  const { metadata, providers } = buildTtsProviders({
    cleanText,
    friendId: params.friendId,
    voicePreset: params.voicePreset,
    accent: params.accent,
    gender: params.gender,
    speechRate,
    encoding,
    timeoutMs,
  });
  const mock: TtsResult = { ...metadata, mode: 'mock', audioUrl: null, mockAudio: true };
  if (!qwenRealtimeReady() || !cleanText) return mock;

  for (const provider of providers) {
    if (await fileExists(provider.targetPath)) return provider.live;
    if (await fileExists(provider.altTargetPath)) return provider.altLive;
  }

  for (const provider of providers) {
    try {
      let bytes: Buffer;
      let targetPath = provider.targetPath;
      let liveResult = provider.live;
      if (provider.model === QWEN_REALTIME_MODEL && encoding === 'mp3') {
        const pcm = await synthesizeQwenPcm(
          cleanText,
          provider.voice,
          metadata.accent,
          Math.min(timeoutMs, 10_000),
        );
        try {
          bytes = await encodeQwenMp3(pcm);
        } catch {
          bytes = wrapQwenWav(pcm);
          targetPath = provider.altTargetPath;
          liveResult = provider.altLive;
        }
      } else {
        bytes = await provider.synthesize();
      }
      await mkdir(STATIC_AUDIO_DIR, { recursive: true });
      const temporaryPath = targetPath + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(temporaryPath, bytes);
        await rename(temporaryPath, targetPath);
      } catch (err) {
        await rm(temporaryPath, { force: true }).catch(() => undefined);
        throw err;
      }
      return { ...liveResult, audioBase64: bytes.toString('base64') };
    } catch (err) {
      console.warn('[synthesizeSpeech] ' + provider.model + ':', (err as Error).message);
    }
  }
  return mock;
}
