import { readFileSync } from 'node:fs';
import type { Accent, Gender } from '@prisma/client';

const VOICES = {
  US: {
    MALE: ['Raymond', 'Zane', 'Evan', 'Ryan'],
    FEMALE: ['Tina', 'Serena', 'Maia', 'Mia'],
  },
  UK: {
    MALE: ['Theo Calm', 'Harvey'],
    FEMALE: ['Liora Mira', 'Katerina'],
  },
} satisfies Record<Accent, Record<Gender, string[]>>;

const TTS_VOICES = {
  US: {
    MALE: ['Andy', 'Brian', 'David'],
    FEMALE: ['Abby', 'Annie', 'Ava', 'Beth', 'Betty', 'Cally', 'Cindy', 'Donna'],
  },
  UK: {
    MALE: ['Eric', 'Luca'],
    FEMALE: ['Emily', 'Luna'],
  },
} satisfies Record<Accent, Record<Gender, string[]>>;

const FALLBACK_PITCH_STEPS = [1.0, 0.95, 1.05, 0.92, 1.08];

type CustomVoiceEntry = {
  voiceId: string;
  accent: Accent;
  gender: Gender;
  voicePreset: string;
  f0Hz?: number;
};

function loadCustomVoices(): {
  byId: Record<string, CustomVoiceEntry>;
  byPreset: Record<string, CustomVoiceEntry>;
} {
  try {
    const raw = readFileSync(new URL('./customVoices.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(raw) as Record<string, CustomVoiceEntry>;
    const byId: Record<string, CustomVoiceEntry> = {};
    const byPreset: Record<string, CustomVoiceEntry> = {};
    for (const [id, entry] of Object.entries(parsed)) {
      if (!entry?.voiceId) continue;
      byId[id] = entry;
      if (entry.voicePreset) byPreset[entry.voicePreset] = entry;
    }
    return { byId, byPreset };
  } catch {
    return { byId: {}, byPreset: {} };
  }
}

const CUSTOM_VOICES = loadCustomVoices();

export function resolveQwenVoice(params: {
  friendId?: string | null;
  accent?: Accent;
  gender?: Gender;
  voicePreset?: string | null;
}) {
  const customEntry =
    (params.friendId ? CUSTOM_VOICES.byId[params.friendId] : undefined) ??
    (params.voicePreset ? CUSTOM_VOICES.byPreset[params.voicePreset] : undefined);

  const accent: Accent =
    params.accent ?? (params.voicePreset?.startsWith('UK_') ? 'UK' : customEntry?.accent ?? 'US');
  const gender: Gender =
    params.gender ??
    (params.voicePreset?.includes('_FEMALE_')
      ? 'FEMALE'
      : params.voicePreset?.includes('_MALE_')
        ? 'MALE'
        : customEntry?.gender ?? 'MALE');

  const customTtsVoice =
    customEntry && customEntry.gender === gender ? customEntry.voiceId : undefined;

  const pool = VOICES[accent][gender];
  const preset = Number(params.voicePreset?.match(/_(\d+)$/)?.[1]);
  const index = Number.isSafeInteger(preset) && preset > 0 ? preset - 1 : 0;
  const ttsPool = TTS_VOICES[accent][gender];
  const fallbackPitch = FALLBACK_PITCH_STEPS[Math.floor(index / ttsPool.length) % FALLBACK_PITCH_STEPS.length];
  const ttsPitch = fallbackPitch !== 1.0 ? fallbackPitch : undefined;
  const ttsRate = ttsPitch !== undefined ? Number((1 / ttsPitch).toFixed(2)) : undefined;

  return {
    accent,
    gender,
    customTtsVoice,
    voiceType: pool[index % pool.length],
    ttsVoice: ttsPool[index % ttsPool.length] + '_v3.1',
    ttsPitch,
    ttsRate,
  };
}
