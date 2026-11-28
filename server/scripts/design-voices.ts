import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Accent, Gender } from '@prisma/client';
import { config } from '../src/config.js';
import { EVA, FRIENDS, TEMP_CONTACTS, voicePresetFor, type FriendSeed } from '../prisma/seed-data/friends.js';
import { QWEN_TTS_MODEL, synthesizeQwenFile } from '../src/services/ai/qwenTts.js';

const OUTPUT_PATH = path.resolve(import.meta.dirname, '../src/services/ai/customVoices.json');
const SLEEP_MS = 600;
const FEMALE_MIN_F0 = 160;
const MALE_MAX_F0 = 165;

export type CustomVoiceEntry = {
  voiceId: string;
  accent: Accent;
  gender: Gender;
  voicePreset: string;
  f0Hz: number;
};

type CustomVoiceMap = Record<string, CustomVoiceEntry>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const VOICE_PROFILES: Record<string, { prompt: string; previewText?: string }> = {
  eva: {
    prompt: 'A calm, poised, articulate 29-year-old American female English teacher with a clear mezzo-soprano voice, gentle warmth, measured pacing, and crisp pronunciation.',
    previewText: 'Good morning! Let us practice one natural phrase together and use it in a real chat today.',
  },
  alex: {
    prompt: 'A decisive, confident 35-year-old American male business partner from Los Angeles with a crisp, grounded baritone voice, steady energetic cadence, and direct delivery.',
  },
  leo: {
    prompt: 'A fast-talking, sharp, efficient 30-year-old American male logistics coordinator with a bright, agile tenor voice, brisk rhythm, and upbeat clarity.',
  },
  tariq: {
    prompt: 'A polite, shrewd, composed 42-year-old British-educated male international buyer with a smooth, resonant, slightly low British RP baritone and poised business cadence.',
  },
  chidi: {
    prompt: 'A warm, hearty, enthusiastic 38-year-old British-English speaking male wholesaler with a rich, vibrant, friendly baritone voice, expressive warmth, and upbeat energy.',
  },
  claire: {
    prompt: 'A refined, rigorous, composed 38-year-old British female procurement director from London with a crisp, polished RP alto voice, poised authority, and clear articulation.',
  },
  marcus: {
    prompt: 'A blunt, impatient, forceful 40-year-old American male customer from Chicago with a slightly gravelly, intense, punchy baritone voice and urgent speaking pace.',
  },
  sophia: {
    prompt: 'A gentle, collaborative, approachable 31-year-old American female project teammate from Boston with a soft, bright, friendly mezzo-soprano voice and natural conversational flow.',
  },
  david: {
    prompt: 'A crisp, authoritative, polished 44-year-old American male banking manager from New York with a clean, deep, measured baritone voice and professional precision.',
  },
  ryan: {
    prompt: 'An easygoing, talkative, charismatic 33-year-old American male trade show peer from Las Vegas with a relaxed, lively, smiling tenor-baritone voice.',
  },
  elena: {
    prompt: 'An opinionated, detail-focused 34-year-old American female brand consultant from San Francisco with a sleek, expressive, crystalline alto voice and sharp cadence.',
  },
  hannah: {
    prompt: 'A polite, reserved, well-mannered 41-year-old British female landlord from London with a clear, soft-spoken, slightly distant RP soprano-mezzo voice.',
  },
  tom: {
    prompt: 'A brisk, helpful, friendly 28-year-old American male airport gate agent from Chicago with a clean, clear, upbeat tenor voice and reassuring tone.',
  },
  megan: {
    prompt: 'A polished, warmly enthusiastic 33-year-old American female boutique hotel manager from New York with a bright, welcoming, melodic mezzo-soprano voice.',
  },
  carlos: {
    prompt: 'A chatty, animated, big-hearted 37-year-old American male rideshare driver from Los Angeles with a cheerful, expressive, slightly raspy tenor voice and lively rhythm.',
  },
  dr_patel: {
    prompt: 'A patient, calm, reassuring 48-year-old British male community doctor from London with a gentle, steady, warm RP baritone voice and unhurried clear diction.',
  },
  grace: {
    prompt: 'An energetic, fast-paced, hospitable 29-year-old American female restaurant hostess from San Francisco with a sparkling, lively, bright soprano voice.',
  },
  rachel: {
    prompt: 'A well-organized, clear, reassuring 34-year-old British female bank support specialist from Manchester with a crisp, steady, pleasant British female mezzo-soprano voice.',
  },
  omar: {
    prompt: 'A down-to-earth, straightforward, reliable 43-year-old American male auto mechanic from Houston with a warm, sturdy, deep Southern-tinged baritone voice.',
  },
  oliver: {
    prompt: 'A considerate, polite, thoughtful 27-year-old British male flatmate from Edinburgh with a light, gentle, friendly young British tenor voice.',
  },
  lisa: {
    prompt: 'A high-energy, motivating, athletic 29-year-old American female personal trainer from Miami with a vibrant, strong, upbeat mezzo-soprano voice.',
  },
  sam: {
    prompt: 'A laid-back, witty, easygoing 31-year-old American male coffee shop regular from New York with a relaxed, warm, dry-humored baritone voice.',
  },
  ben: {
    prompt: 'A fast-talking, excited 26-year-old American male tech geek from Seattle with a quick, bright, curious young tenor voice and rapid cadence.',
  },
  chloe: {
    prompt: 'A sunny, bubbly, outdoorsy 25-year-old American female running buddy from San Diego with a fresh, airy, cheerful young soprano voice.',
  },
  liam: {
    prompt: 'A playful, joking, sociable 32-year-old British male pub friend from Manchester with an energetic, cheeky, warm British tenor-baritone voice.',
  },
  zoe: {
    prompt: 'A lively, dramatic, expressive 27-year-old American female food blogger from Chicago with a bright, bubbly, animated high soprano voice.',
  },
  maya: {
    prompt: 'An artistic, observant, dreamy 30-year-old American female indie photographer from Portland with a soft, airy, warm contralto-mezzo voice and thoughtful pacing.',
  },
  noah: {
    prompt: 'A gentle, reflective, intellectual 36-year-old British male podcast host from Oxford with a velvety, calm, resonant RP baritone voice.',
  },
  jake: {
    prompt: 'A hearty, dependable, outdoorsy 34-year-old American male hiking leader from Denver with a clear, open, robust baritone voice.',
  },
  mia: {
    prompt: 'A warm, sweet, neighborly 28-year-old American female community neighbor from Austin with a soft, smiling, natural mezzo-soprano voice.',
  },
  olivia: {
    prompt: 'A deeply warm, affectionate, intimate 35-year-old British female longtime friend from London with a rich, tender, expressive RP alto voice.',
  },
  kevin_temp: {
    prompt: 'A brisk, businesslike 39-year-old American male trade buyer making a quick inquiry with a neutral, crisp, matter-of-fact baritone voice.',
  },
  nina_temp: {
    prompt: 'A crisp, no-nonsense, brisk 26-year-old American female courier from a delivery service with a bright, fast, clear young female voice.',
  },
  danny_temp: {
    prompt: 'A courteous, attentive 31-year-old British male restaurant host with a polite, bright, pleasant British RP tenor voice.',
  },
};

function prefixFor(id: string): string {
  const clean = id.replace(/_temp$/, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  return ('kt' + clean).slice(0, 10);
}

function estimateMedianF0(wav: Buffer): number {
  if (wav.length <= 44) return 0;
  const pcm = new Int16Array(wav.buffer, wav.byteOffset + 44, Math.floor((wav.length - 44) / 2));
  const sr = 24_000;
  const frameLen = 720;
  const minLag = Math.floor(sr / 380);
  const maxLag = Math.floor(sr / 75);
  const f0s: number[] = [];
  for (let start = 0; start + frameLen + maxLag < pcm.length; start += frameLen) {
    let energy = 0;
    for (let i = 0; i < frameLen; i++) energy += pcm[start + i] * pcm[start + i];
    if (energy / frameLen < 500_000) continue;
    let bestLag = 0;
    let bestCorr = -Infinity;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0;
      for (let i = 0; i < frameLen; i++) corr += pcm[start + i] * pcm[start + i + lag];
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }
    if (bestLag > 0) f0s.push(sr / bestLag);
  }
  f0s.sort((a, b) => a - b);
  return Math.round(f0s[Math.floor(f0s.length / 2)] ?? 0);
}

async function callCustomization(body: Record<string, unknown>, retries = 5): Promise<any> {
  const { apiKey, workspaceId, region } = config.qwenRealtime;
  const endpoint = `https://${workspaceId}.${region}.maas.aliyuncs.com/api/v1/services/audio/tts/customization`;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      if (attempt < retries) {
        const waitMs = 1500 * Math.pow(2, attempt);
        console.warn(`  [network/timeout] ${(err as Error).message}, retrying in ${waitMs}ms...`);
        await sleep(waitMs);
        continue;
      }
      throw err;
    }
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const waitMs = 1500 * Math.pow(2, attempt);
      console.warn(`  [${res.status}] retrying in ${waitMs}ms...`);
      await sleep(waitMs);
      continue;
    }
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status} ${json?.code ?? ''}: ${json?.message ?? text.slice(0, 160)}`);
      (err as any).status = res.status;
      throw err;
    }
    return json;
  }
  throw new Error('Exhausted retries');
}

async function createVoice(friend: FriendSeed, prompt: string, previewText: string): Promise<{ voiceId: string; f0Hz: number }> {
  const json = await callCustomization({
    model: 'voice-enrollment',
    input: {
      action: 'create_voice',
      target_model: QWEN_TTS_MODEL,
      voice_prompt: prompt,
      preview_text: previewText,
      prefix: prefixFor(friend.id),
      language_hints: ['en'],
    },
    parameters: {
      sample_rate: 24_000,
      response_format: 'wav',
    },
  });
  const voiceId: string | undefined = json?.output?.voice_id ?? json?.output?.voice;
  const b64: string | undefined = json?.output?.preview_audio?.data;
  if (!voiceId) throw new Error('create_voice did not return voice_id: ' + JSON.stringify(json));
  const f0Hz = b64 ? estimateMedianF0(Buffer.from(b64, 'base64')) : 0;
  return { voiceId, f0Hz };
}

async function deleteVoiceQuietly(voiceId: string) {
  await callCustomization({
    model: 'voice-enrollment',
    input: { action: 'delete_voice', voice_id: voiceId },
  }, 1).catch(() => undefined);
}

function genderOk(gender: Gender, f0Hz: number): boolean {
  if (f0Hz <= 0) return true;
  return gender === 'FEMALE' ? f0Hz >= FEMALE_MIN_F0 : f0Hz <= MALE_MAX_F0;
}

async function provisionCharacter(friend: FriendSeed, voicePreset: string): Promise<CustomVoiceEntry> {
  const profile = VOICE_PROFILES[friend.id];
  if (!profile) throw new Error(`Missing voice profile for ${friend.id}`);
  const previewText = (profile.previewText ?? friend.openerEn).slice(0, 190);
  const accentLabel = friend.accent === 'UK' ? 'British RP English' : 'General American English';

  const prompts = [
    profile.prompt,
    friend.gender === 'FEMALE'
      ? `Clearly feminine, bright, higher-pitched ${accentLabel} young adult woman voice. ${profile.prompt}`
      : `Clearly masculine, deep, resonant lower-pitched ${accentLabel} adult man voice. ${profile.prompt}`,
    friend.gender === 'FEMALE'
      ? `Distinctly female soprano ${accentLabel} woman speaking brightly and clearly, warm feminine timbre.`
      : `Distinctly male deep baritone ${accentLabel} man speaking steadily and clearly, rich masculine timbre.`,
  ];

  let lastResult: { voiceId: string; f0Hz: number } | null = null;
  for (let i = 0; i < prompts.length; i++) {
    const res = await createVoice(friend, prompts[i], previewText);
    lastResult = res;
    if (genderOk(friend.gender, res.f0Hz)) {
      return {
        voiceId: res.voiceId,
        accent: friend.accent,
        gender: friend.gender,
        voicePreset,
        f0Hz: res.f0Hz,
      };
    }
    console.warn(`  [gender F0 retry ${i + 1}] ${friend.id} (${friend.gender}) got ${res.f0Hz}Hz, retrying...`);
    await deleteVoiceQuietly(res.voiceId);
    await sleep(SLEEP_MS);
  }
  throw new Error(`Gender F0 check failed for ${friend.id} (${friend.gender}): got ${lastResult?.f0Hz}Hz`);
}

async function main() {
  if (!config.qwenRealtime.apiKey || !config.qwenRealtime.workspaceId) {
    throw new Error('Missing DASHSCOPE_API_KEY or DASHSCOPE_WORKSPACE_ID');
  }

  let existing: CustomVoiceMap = {};
  try {
    existing = JSON.parse(await readFile(OUTPUT_PATH, 'utf8')) as CustomVoiceMap;
  } catch {
    existing = {};
  }

  const all: FriendSeed[] = [EVA, ...FRIENDS, ...TEMP_CONTACTS];
  const presetMap = voicePresetFor(all);

  // Smoke test Claire (UK FEMALE) first before provisioning the rest.
  const claire = all.find((f) => f.id === 'claire')!;
  if (!existing.claire) {
    console.log('Running smoke test on claire (UK FEMALE)...');
    const entry = await provisionCharacter(claire, presetMap.claire);
    const wav = await synthesizeQwenFile(claire.openerEn, entry.voiceId, 'wav');
    const synthF0 = estimateMedianF0(wav);
    console.log(`  Smoke test claire OK: voiceId=${entry.voiceId}, previewF0=${entry.f0Hz}Hz, synthF0=${synthF0}Hz, wavBytes=${wav.length}`);
    if (synthF0 > 0 && synthF0 < FEMALE_MIN_F0) {
      throw new Error(`Smoke test claire synth F0 too low: ${synthF0}Hz`);
    }
    existing.claire = { ...entry, f0Hz: synthF0 || entry.f0Hz };
    await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
    await writeFile(OUTPUT_PATH, JSON.stringify(existing, null, 2) + '\n');
    await sleep(SLEEP_MS);
  }

  for (const friend of all) {
    if (existing[friend.id]?.voiceId && genderOk(friend.gender, existing[friend.id].f0Hz)) {
      console.log(`SKIP ${friend.id} (${friend.accent} ${friend.gender}) -> ${existing[friend.id].voiceId} (${existing[friend.id].f0Hz}Hz)`);
      continue;
    }
    console.log(`Creating ${friend.id} (${friend.accent} ${friend.gender})...`);
    const entry = await provisionCharacter(friend, presetMap[friend.id]);
    existing[friend.id] = entry;
    await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
    await writeFile(OUTPUT_PATH, JSON.stringify(existing, null, 2) + '\n');
    console.log(`  OK ${friend.id}: ${entry.voiceId} (${entry.f0Hz}Hz)`);
    await sleep(SLEEP_MS);
  }

  console.log(`\nDone! Provisioned ${Object.keys(existing).length}/${all.length} voices in ${OUTPUT_PATH}`);
}

main().catch((err) => {
  console.error('FAILED:', err);
  process.exitCode = 1;
});
