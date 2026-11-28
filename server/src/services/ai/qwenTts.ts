import { config } from '../../config.js';

export const QWEN_TTS_MODEL = 'qwen-audio-3.1-tts-flash';

export async function synthesizeQwenFile(
  text: string,
  voice: string,
  format: 'mp3' | 'wav',
  options?: { pitch?: number; rate?: number; instruction?: string; timeoutMs?: number },
): Promise<Buffer> {
  const { apiKey, workspaceId, region } = config.qwenRealtime;
  const signal = AbortSignal.timeout(options?.timeoutMs ?? 8_000);
  const input: Record<string, unknown> = { text, voice, format, sample_rate: 24_000 };
  if (options?.pitch !== undefined) input.pitch = options.pitch;
  if (options?.rate !== undefined) input.rate = options.rate;
  if (options?.instruction) input.instruction = options.instruction;

  const response = await fetch(
    'https://' + workspaceId + '.' + region + '.maas.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer',
    {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: QWEN_TTS_MODEL,
        input,
      }),
      signal,
      redirect: 'error',
    },
  );
  const result = await response.json().catch(() => null) as {
    code?: string;
    request_id?: string;
    output?: { finish_reason?: string; audio?: { url?: string } };
  } | null;
  const audioUrl = result?.output?.audio?.url;
  if (!response.ok || result?.output?.finish_reason !== 'stop' || !audioUrl) {
    const logField = (value: unknown) =>
      typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,120}$/.test(value) ? value : 'unknown';
    throw new Error('Qwen TTS HTTP ' + response.status + ' code=' + logField(result?.code)
      + ' requestId=' + logField(result?.request_id));
  }

  const url = new URL(audioUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password
      || !/^[a-z0-9-]+\.oss-[a-z0-9-]+\.aliyuncs\.com$/.test(url.hostname)) {
    throw new Error('Qwen TTS returned an unexpected audio download host');
  }
  // DashScope may return an HTTP OSS URL. The same signed object can be fetched over TLS.
  url.protocol = 'https:';
  const audio = await fetch(url, { signal, redirect: 'error' });
  if (!audio.ok) throw new Error('Qwen TTS audio download HTTP ' + audio.status);
  const bytes = Buffer.from(await audio.arrayBuffer());
  const isWav = bytes.length > 44 && bytes.toString('ascii', 0, 4) === 'RIFF'
    && bytes.toString('ascii', 8, 12) === 'WAVE';
  const isMp3 = bytes.length > 3 && (bytes.toString('ascii', 0, 3) === 'ID3'
    || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0));
  if (format === 'wav' ? !isWav : !isMp3) throw new Error('Qwen TTS returned invalid ' + format + ' audio');
  return bytes;
}
