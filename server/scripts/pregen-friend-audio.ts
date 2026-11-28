import { config, qwenRealtimeReady } from '../src/config.js';
import { prisma } from '../src/db.js';
import { synthesizeSpeech } from '../src/services/ai/volcSpeech.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (!qwenRealtimeReady()) {
    throw new Error('Qwen TTS is not configured (check DASHSCOPE_API_KEY / DASHSCOPE_WORKSPACE_ID)');
  }

  const friends = await prisma.friend.findMany({
    where: { kind: { not: 'TEACHER' } },
    orderBy: { sortOrder: 'asc' },
  });

  console.log(`\n1) Synthesizing openers for ${friends.length} non-teacher friends...`);
  for (const f of friends) {
    const tts = await synthesizeSpeech({
      text: f.openerEn,
      friendId: f.id,
      voicePreset: f.voicePreset,
      accent: f.accent,
      gender: f.gender,
      timeoutMs: 12_000,
    });
    if (!tts.audioUrl) throw new Error(`Opener TTS failed for ${f.id}`);
    console.log(`  · ${f.id} (${f.accent} ${f.gender}) voice=${tts.voiceType} url=${tts.audioUrl}${tts.audioBase64 ? ' [new]' : ' [cached]'}`);
    if (tts.audioBase64) await sleep(350);
  }

  const tracks = await prisma.sentenceTrack.findMany({
    include: { friend: true, lessons: { orderBy: { lessonNo: 'asc' } } },
    orderBy: { sortOrder: 'asc' },
  });
  console.log(`\n2) Synthesizing sentence lessons for ${tracks.length} tracks...`);
  for (const track of tracks) {
    for (const lesson of track.lessons) {
      const tts = await synthesizeSpeech({
        text: lesson.en,
        friendId: track.friend.id,
        voicePreset: track.friend.voicePreset,
        accent: track.friend.accent,
        gender: track.friend.gender,
        timeoutMs: 12_000,
      });
      if (!tts.audioUrl) throw new Error(`Lesson TTS failed for ${track.id}#${lesson.lessonNo}`);
      await prisma.sentenceLesson.update({
        where: { id: lesson.id },
        data: { audioUrl: tts.audioUrl },
      });
      console.log(`  · ${track.id}#${lesson.lessonNo} (${track.friend.id}) voice=${tts.voiceType} url=${tts.audioUrl}`);
      if (tts.audioBase64) await sleep(350);
    }
  }

  console.log('\n3) Backfilling existing FRIEND VOICE messages in DB...');
  const messages = await prisma.message.findMany({
    where: { sender: 'FRIEND', type: 'VOICE', textEn: { not: null } },
    include: { conversation: { include: { friend: true } } },
    orderBy: { createdAt: 'asc' },
  });
  let updatedMsgs = 0;
  for (const msg of messages) {
    const f = msg.conversation.friend;
    if (f.kind === 'TEACHER' || !msg.textEn?.trim()) continue;
    const tts = await synthesizeSpeech({
      text: msg.textEn,
      friendId: f.id,
      voicePreset: f.voicePreset,
      accent: f.accent,
      gender: f.gender,
      speechRate: msg.speechRate ?? 1.0,
      timeoutMs: 12_000,
    });
    if (!tts.audioUrl) continue;
    if (msg.audioUrl !== tts.audioUrl || !msg.durationSec) {
      await prisma.message.update({
        where: { id: msg.id },
        data: {
          audioUrl: tts.audioUrl,
          durationSec: msg.durationSec ?? tts.durationSec,
        },
      });
      updatedMsgs++;
    }
    if (tts.audioBase64) await sleep(350);
  }
  console.log(`  · Checked ${messages.length} FRIEND VOICE messages, updated ${updatedMsgs}.`);
  console.log('\n✅ pregen-friend-audio complete! config.content.audioCdnBaseUrl=' + (config.content.audioCdnBaseUrl || '(local)'));
}

main()
  .catch((err) => {
    console.error('❌ pregen-friend-audio failed:', err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
