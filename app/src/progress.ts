import type {
  ApiChunk,
  ApiCircle,
  ApiConversation,
  ApiInlineUpgrade,
  ApiLinkingTip,
  ApiMessage,
  ApiSceneBrief,
  ApiUserChunkItem,
} from './api';

export type InputMode = 'voice' | 'text';
export type NoteStatus = 'learning' | 'mastered';
export type Note = {
  status: NoteStatus;
  source: string;
  voiceMastered?: boolean;
  inputMode?: InputMode;
  assisted?: boolean;
  reviewAt?: number;
  lastVoiceUri?: string;
  lastSpokenEn?: string;
  lastSpokenAt?: number;
  practiceQueueKind?: 'WORD' | 'SENTENCE';
  queuedSentenceAt?: string;
};

export type Message = {
  id: string;
  sender: 'self' | 'other';
  en: string;
  zh?: string;
  kind: 'voice' | 'text' | 'scene_brief';
  sceneBrief?: ApiSceneBrief | null;
  uri?: string;
  audioUrl?: string;
  seconds?: number;
  inputMode?: InputMode;
  assisted?: boolean;
  rate?: number;
  hits?: string[];
  hitMastery?: 'voice' | 'warmup';
  inlineUpgrade?: ApiInlineUpgrade | null;
  linkingTip?: ApiLinkingTip | null;
  defaultExpanded?: boolean;
  createdAt?: string;
};

export type Chat = {
  conversationId?: string;
  messages: Message[];
  rounds: number;
  noHelpStreak: number;
  slow?: boolean;
  unread?: boolean;
  archived?: boolean;
  isFirstSession?: boolean;
  subtitlesExpanded?: boolean;
  speechRate?: number;
  lastPreview?: string;
  lastMessageAt?: string | null;
  starterChunk?: ApiChunk | null;
  sceneBrief?: ApiSceneBrief | null;
  evaReviewed?: boolean;
};

export type Profile = {
  circle: ApiCircle;
  level: 'stuck' | 'stiff' | 'zero';
  startedAt: number;
  primaryFriend: string;
};

export type LessonFilter = 'all' | 'voice' | NoteStatus;
export type LearningPage = 'Words' | 'Sentences' | 'Reading' | 'Notes';

export type Progress = {
  profile: Profile | null;
  theme: 'system' | 'light' | 'dark';
  reminder: string;
  reminderTimes: string[];
  reminderEnabled: boolean;
  dnd: boolean;
  dndStart: string;
  dndEnd: string;
  notes: Record<string, Note>;
  seenLearning: Partial<Record<LearningPage, string[]>>;
  queue: string[];
  track: string;
  drills: Record<string, boolean>;
  read: Record<number, boolean>;
  chats: Record<string, Chat>;
  visited: Record<string, boolean>;
  firstChatId: string | null;
  firstReviewedAt: number | null;
  subtitlesReady: boolean;
  followup: { friendId: string; due: number; summary: string; delivered: boolean } | null;
  spokenDates: string[];
};

export const MAX_DAILY_REMINDERS = 8;

export function parseValidHHMM(raw: string): string | null {
  const normalized = raw.trim().replace(/：/g, ':');
  const match = /^(\d{1,2}):(\d{2})$/.exec(normalized);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function normalizeReminderTimes(times?: string[] | null, fallback?: string): string[] {
  const unique = new Set<string>();
  for (const item of times ?? []) {
    const valid = parseValidHHMM(item);
    if (valid) unique.add(valid);
  }
  if (unique.size === 0) {
    unique.add(parseValidHHMM(fallback ?? '') ?? '08:30');
  }
  return Array.from(unique).sort((a, b) => a.localeCompare(b)).slice(0, MAX_DAILY_REMINDERS);
}

export const freshProgress = (): Progress => ({
  profile: null,
  theme: 'dark',
  reminder: '08:30',
  reminderTimes: ['08:30'],
  reminderEnabled: true,
  dnd: true,
  dndStart: '22:30',
  dndEnd: '07:30',
  notes: {},
  seenLearning: {},
  queue: [],
  track: '',
  drills: {},
  read: {},
  chats: {},
  visited: {},
  firstChatId: null,
  firstReviewedAt: null,
  subtitlesReady: false,
  followup: null,
  spokenDates: [],
});

export function hasNewLearningItems(items: string[], seen: string[] | undefined) {
  if (!seen) return false;
  const seenIds = new Set(seen);
  return items.some(id => !seenIds.has(id));
}

export function queuedSentences(notes: Record<string, Note>) {
  return Object.keys(notes)
    .filter((phrase) => notes[phrase].queuedSentenceAt)
    .sort((a, b) => notes[a].queuedSentenceAt!.localeCompare(notes[b].queuedSentenceAt!) || a.localeCompare(b));
}

export function dayKey(at: number) {
  const date = new Date(at);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join('-');
}

export function addNote(progress: Progress, phrase: string, status: NoteStatus, source: string): Progress {
  const key = phrase.toLowerCase();
  const prior = progress.notes[key];
  if (prior?.status === 'mastered' || prior?.status === status) return progress;
  return { ...progress, notes: { ...progress.notes, [key]: { ...prior, status, source } } };
}

export function chineseDominant(text: string) {
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0;
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  return letters > 0 && han / letters > 0.6;
}

export function parseClientSceneBrief(raw: unknown): ApiSceneBrief | null {
  if (!raw) return null;
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object') obj = parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  } else if (typeof raw === 'object') {
    obj = raw as Record<string, unknown>;
  }
  if (!obj) return null;
  const rawBackground = typeof obj.background === 'string' ? obj.background.trim() : '';
  if (!rawBackground) return null;
  const legacyMatch = rawBackground.match(/[（(]可顺手试试「([^」]+)」[）)]\s*$/);
  const background = legacyMatch ? rawBackground.slice(0, legacyMatch.index).trim() || rawBackground : rawBackground;
  const legacySuggestedPhrase = legacyMatch?.[1]?.trim() ? `可顺手表达「${legacyMatch[1].trim()}」` : undefined;
  const mode = obj.mode === 'CASUAL' ? 'CASUAL' : 'SCENARIO';
  const tag = typeof obj.tag === 'string' && obj.tag.trim()
    ? obj.tag.trim()
    : mode === 'SCENARIO' ? '情景演练' : '日常闲聊';
  const talkAngles = Array.isArray(obj.talkAngles)
    ? obj.talkAngles
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim())
        .slice(0, 4)
    : undefined;
  const suggestedPhrase =
    typeof obj.suggestedPhrase === 'string' && obj.suggestedPhrase.trim()
      ? obj.suggestedPhrase.trim()
      : legacySuggestedPhrase;
  return {
    mode,
    tag,
    ...(typeof obj.userRole === 'string' && obj.userRole.trim() ? { userRole: obj.userRole.trim() } : {}),
    background,
    ...(typeof obj.topicFocus === 'string' && obj.topicFocus.trim() ? { topicFocus: obj.topicFocus.trim() } : {}),
    ...(typeof obj.goal === 'string' && obj.goal.trim() ? { goal: obj.goal.trim() } : {}),
    ...(talkAngles && talkAngles.length > 0 ? { talkAngles } : {}),
    ...(suggestedPhrase ? { suggestedPhrase } : {}),
  };
}

export function mapApiMessage(
  m: ApiMessage,
  subtitlesExpanded: boolean,
  localUri?: string,
): Message | null {
  if (m.type === 'ARCHIVE_BAR' || m.type === 'SYSTEM_TIP' || m.type === 'SCENE_BRIEF' || m.blockedChinese) {
    return null;
  }
  const sender: 'self' | 'other' = m.sender === 'USER' ? 'self' : 'other';
  const kind: 'voice' | 'text' = m.type === 'VOICE' ? 'voice' : 'text';
  const localHits = (m.hits ?? []).filter((h) => h.level !== 'SEMANTIC');
  const hits = localHits
    .map((h) => h.chunk?.canonicalForm)
    .filter((v): v is string => Boolean(v));
  const hitMastery: 'voice' | 'warmup' | undefined = hits.length
    ? m.inputMode === 'VOICE' && !m.scaffoldAssisted
      ? 'voice'
      : 'warmup'
    : undefined;
  return {
    id: m.id,
    sender,
    en: m.textEn ?? '',
    zh: m.textZh ?? undefined,
    kind,
    uri: localUri,
    audioUrl: m.audioUrl ?? undefined,
    seconds: m.durationSec ?? undefined,
    inputMode: m.inputMode === 'TEXT' ? 'text' : m.inputMode === 'VOICE' ? 'voice' : undefined,
    assisted: m.scaffoldAssisted,
    rate: m.speechRate ?? 1,
    hits: hits.length ? hits : undefined,
    hitMastery,
    inlineUpgrade: m.inlineUpgrade ?? null,
    linkingTip: m.linkingTip ?? null,
    defaultExpanded: sender === 'other' && kind === 'voice' ? subtitlesExpanded : false,
    createdAt: m.createdAt,
  };
}

export function mapApiConversationToChat(conv: ApiConversation, prevChat?: Chat): Chat {
  const localUris = new Map<string, string>();
  const prevUpgrades = new Map<string, ApiInlineUpgrade>();
  const prevLinkingTips = new Map<string, ApiLinkingTip>();
  for (const m of prevChat?.messages ?? []) {
    if (m.uri) localUris.set(m.id, m.uri);
    if (m.inlineUpgrade) prevUpgrades.set(m.id, m.inlineUpgrade);
    if (m.linkingTip) prevLinkingTips.set(m.id, m.linkingTip);
  }
  const latestBriefFromMessages = conv.messages
    ? [...conv.messages]
        .reverse()
        .filter((m) => m.type === 'SCENE_BRIEF')
        .map((m) => parseClientSceneBrief(m.textEn))
        .find((b): b is ApiSceneBrief => b !== null) ?? null
    : null;
  const messages = conv.messages
    ? conv.messages
        .map((m) => {
          const mapped = mapApiMessage(m, conv.subtitlesExpanded, localUris.get(m.id));
          if (!mapped) return null;
          const upgrade = mapped.inlineUpgrade ?? prevUpgrades.get(m.id);
          const linkingTip = mapped.linkingTip ?? prevLinkingTips.get(m.id);
          if (upgrade) mapped.inlineUpgrade = upgrade;
          if (linkingTip) mapped.linkingTip = linkingTip;
          return mapped;
        })
        .filter((m): m is Message => m !== null)
    : (prevChat?.messages ?? []).filter((m) => m.kind !== 'scene_brief');

  return {
    conversationId: conv.id,
    messages,
    rounds: conv.roundCount,
    noHelpStreak: conv.noHelpStreak,
    slow: conv.speechRate < 1,
    unread: conv.unreadCount > 0,
    archived: conv.status === 'ARCHIVED',
    isFirstSession: conv.isFirstSession,
    subtitlesExpanded: conv.subtitlesExpanded,
    speechRate: conv.speechRate,
    lastPreview: conv.lastPreview ?? prevChat?.lastPreview,
    lastMessageAt: conv.lastMessageAt ?? prevChat?.lastMessageAt ?? null,
    starterChunk: conv.starterChunk ?? prevChat?.starterChunk ?? null,
    sceneBrief: parseClientSceneBrief(conv.sceneBrief) ?? latestBriefFromMessages ?? prevChat?.sceneBrief ?? null,
    evaReviewed: Boolean(conv.evaReviewedAt),
  };
}

export function mapApiChunksToNotes(
  items: ApiUserChunkItem[],
  previousNotes: Record<string, Note> = {},
): Record<string, Note> {
  const notes: Record<string, Note> = {};
  for (const item of items) {
    if (item.uiState === 'UNSEEN') continue;
    const key = item.chunk.canonicalForm.toLowerCase();
    const previous = previousNotes[key];
    notes[key] = {
      lastVoiceUri: previous?.lastVoiceUri,
      lastSpokenEn: previous?.lastSpokenEn,
      lastSpokenAt: previous?.lastSpokenAt,
      status: item.uiState === 'MASTERED' ? 'mastered' : 'learning',
      source: item.sourceLabel || '生词笔记',
      voiceMastered: item.voiceMastered,
      inputMode:
        item.lastInputMode === 'TEXT'
          ? 'text'
          : item.lastInputMode === 'VOICE'
            ? 'voice'
            : undefined,
      assisted: item.fadingStage > 0,
      practiceQueueKind: item.practiceQueueKind ?? undefined,
      queuedSentenceAt: item.practiceQueueKind === 'SENTENCE' && !item.practiceDoneAt
        ? item.practiceQueuedAt ?? undefined
        : undefined,
    };
  }
  return notes;
}
