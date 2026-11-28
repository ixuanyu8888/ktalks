import { apiUrl as remoteApiUrl } from '../ios-builds.json';

export const API_BASE_URL = (
  (__DEV__ && process.env.EXPO_PUBLIC_KTALK_DEV_API_URL?.trim()) || remoteApiUrl
).replace(/\/+$/, '');

export const DEMO_USER_ID = 'demo_user';
let authUserId = DEMO_USER_ID;
let authToken: string | null = null;

export function getAuthUserId(): string {
  return authUserId;
}

export function setAuthUserId(userId?: string | null): void {
  const clean = userId?.trim();
  authUserId = clean || DEMO_USER_ID;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setAuthToken(token?: string | null): void {
  const clean = token?.trim();
  authToken = clean || null;
}

const REQUEST_TIMEOUT_MS = 12_000;
const AI_REQUEST_TIMEOUT_MS = 30_000;
// A chat turn can wait for ASR, semantic matching, a reply, TTS and Eva's review.
const CHAT_REQUEST_TIMEOUT_MS = 90_000;

export type ApiCircle = 'TRADE' | 'LIFE' | 'SOCIAL';
export type ApiSpeakLevel = 'STUCK' | 'STIFF' | 'ZERO';
export type ApiPersonaType = 'DAILY_DOMESTIC' | 'GENERAL_WORK' | 'TRADE_GLOBAL' | 'ABROAD_PREP';
export type ApiInteractionMode = 'CASUAL' | 'SCENARIO';
export type ApiAccent = 'US' | 'UK';
export type ApiGender = 'MALE' | 'FEMALE';
export type ApiFriendKind = 'TEACHER' | 'FRIEND' | 'TEMP';
export type ApiThemePref = 'SYSTEM' | 'LIGHT' | 'DARK';
export type ApiUiState = 'UNSEEN' | 'RESERVE' | 'MASTERED';
export type ApiLearnSource = 'ONBOARDING' | 'DAILY_WORDS' | 'SENTENCE' | 'READING' | 'CHAT' | 'EVA';
export type ApiWordRating = 'UNKNOWN' | 'FUZZY' | 'MASTERED';
export type ApiInputMode = 'VOICE' | 'TEXT';

export type ApiSceneBrief = {
  mode: ApiInteractionMode;
  tag: string;
  userRole?: string;
  background: string;
  topicFocus?: string;
  goal?: string;
  talkAngles?: string[];
  suggestedPhrase?: string;
};

export type ApiStarterOption = {
  level: 1 | 2 | 3;
  en: string;
  zh: string;
  stanceZh?: string;
  chunk?: string;
  chunkId?: string | null;
};

export type ApiChunk = {
  id: string;
  canonicalForm: string;
  variants: string[];
  ipa: string;
  stress: string | null;
  zh: string;
  exampleEn: string | null;
  exampleZh: string | null;
  category: string | null;
  domainTags: string[];
  circle: ApiCircle | null;
  audioUrl: string | null;
  exampleAudioUrl?: string | null;
};

export type ApiFriend = {
  id: string;
  kind: ApiFriendKind;
  name: string;
  initial: string;
  roleLabel: string;
  circle: ApiCircle | null;
  accent: ApiAccent;
  gender: ApiGender;
  personality: string;
  topics: string[];
  domainTags: string[];
  city: string | null;
  bio: string | null;
  voicePreset: string;
  openerEn: string;
  openerZh: string;
  openerSec: number;
  openerAudioUrl?: string | null;
  interactionMode?: ApiInteractionMode;
  defaultSceneBrief?: ApiSceneBrief | null;
  starterOptions?: ApiStarterOption[] | null;
  relation?: {
    friendId: string;
    lastOutreachAt: string | null;
    lastUserReplyAt: string | null;
    memorySummary: string | null;
  } | null;
};

export type ApiCircleStarter = {
  circle: ApiCircle;
  chunkId: string;
  friendId: string;
  hintZh: string;
  chunk: ApiChunk;
  friend: {
    id: string;
    name: string;
    initial?: string;
    roleLabel: string;
    accent: ApiAccent;
  };
};

export type ApiBasicProfile = {
  gender: 'MALE' | 'FEMALE' | 'OTHER' | null;
  city: string;
  occupation: string;
  recentPlan: string;
  customInterest: string;
};

export type ApiUser = {
  id: string;
  phone?: string | null;
  nickname: string;
  avatarInitial: string;
  focusCircle: ApiCircle;
  speakLevel: ApiSpeakLevel | null;
  englishName?: string | null;
  personaType?: ApiPersonaType | null;
  interests?: string[];
  personaBio?: string | null;
  basicProfile?: ApiBasicProfile | null;
  globalMemory?: string | null;
  personaUpdatedAt?: string | null;
  evaPersonaAskedAt?: string | null;
  reminderEnabled?: boolean;
  reminderTime: string;
  reminderTimes?: string[];
  dndEnabled: boolean;
  dndStart: string;
  dndEnd: string;
  theme: ApiThemePref;
  timezone: string;
  streakDays: number;
  lastSpokeDate: string | null;
  micPermissionAskedAt: string | null;
  micPermissionGranted: boolean | null;
  firstSessionDoneAt: string | null;
  fullListUnlockAt: string | null;
};

export type ApiNotebookStats = {
  reserveTotal: number;
  masteredTotal: number;
  voiceMasteredTotal: number;
  warmedUpTotal?: number;
  streakDays: number;
  celebrationText: string;
};

export type ApiUserMeResponse = {
  user: ApiUser;
  stats: ApiNotebookStats;
  firstWeek: {
    micPermissionAsked: boolean;
    micPermissionGranted: boolean | null;
    firstSessionDone: boolean;
    fullListUnlockAt: string | null;
    isFullListUnlocked: boolean;
  };
  circleStarter: ApiCircleStarter | null;
};

export type ApiProactiveItem = {
  id: string;
  userId: string;
  friendId: string;
  kind: 'NEXT_DAY_FOLLOWUP' | 'DIRECTOR_OUTREACH' | 'TEMP_INQUIRY';
  status: 'SCHEDULED' | 'DELIVERED' | 'CANCELLED' | 'SKIPPED';
  basedOnSummary: string | null;
  localNotificationId: string | null;
  messageEn: string | null;
  messageZh: string | null;
  scheduledAt: string;
  deliveredAt: string | null;
  friend?: {
    id: string;
    name: string;
    initial: string;
    roleLabel: string;
    accent: ApiAccent;
  };
};

export type ApiDeliveredProactive = {
  proactiveId: string;
  conversationId: string;
  messageId: string;
  friend: {
    id: string;
    name: string;
    initial: string;
    roleLabel: string;
    accent: ApiAccent;
    kind: ApiFriendKind;
    city: string | null;
  };
  message: {
    id: string;
    textEn: string;
    textZh: string | null;
    durationSec: number;
    audioUrl: string | null;
    createdAt: string;
  };
};

export type ApiHomeResponse = {
  user: {
    id: string;
    nickname: string;
    focusCircle: ApiCircle;
    theme: ApiThemePref;
    isFullListUnlocked: boolean;
    firstSessionDone: boolean;
  };
  pinnedEva: {
    friend: {
      id: string;
      name: string;
      initial: string;
      roleLabel: string;
      openerEn: string;
    } | null;
    unreadCount: number;
    lastPreview: string;
    lastMessageAt: string | null;
  };
  modules: Array<{
    key: string;
    title: string;
    badge: string;
    unlocked: boolean;
    masteredTotal?: number;
    reserveTotal?: number;
  }>;
  conversations: ApiConversation[];
  starter: ApiCircleStarter | null;
  pendingNotifications: ApiProactiveItem[];
};

export type ApiFriendsResponse = {
  friends: ApiFriend[];
  teacher: ApiFriend | null;
  groups: Record<ApiCircle, ApiFriend[]>;
  recommendedIds?: string[];
  starters: ApiCircleStarter[];
  starterChunks?: ApiChunk[];
  total: number;
};

export type ApiDailyWordItem = {
  id: string;
  date: string;
  order: number;
  chunkId: string;
  chunk: ApiChunk;
  bucket?: string;
  originHint: string;
  originContext?: string | null;
  originFriendId: string | null;
  userRating: ApiWordRating | null;
  attempts: number;
  uiState: ApiUiState;
  voiceMastered: boolean;
};

export type ApiDailyWordsResponse = {
  date: string | null;
  total: number;
  completedCount: number;
  recommendedGoal?: number;
  speakLevel?: ApiSpeakLevel | null;
  activeTrackTitle?: string | null;
  activeFriendId?: string | null;
  items: ApiDailyWordItem[];
};

export type ApiSentenceDrill = {
  zh: string;
  en: string;
};

export type ApiDrillEvalResponse = {
  trackId: string;
  lessonNo: number;
  drillIndex: number;
  passed: boolean;
  score: number;
  matchedWords: string[];
  feedbackZh: string;
  upgradeEn?: string | null;
  mode: 'local' | 'live';
};

export type ApiPracticeContext = {
  source: 'WORDS' | 'SENTENCE' | 'READING' | 'NOTES';
  title: string;
  promptZh?: string;
  readingTitle?: string;
  readingSummary?: string;
};

export type ApiSentenceLesson = {
  id: string;
  trackId: string;
  lessonNo: number;
  headline: string;
  meta: string;
  durationSec: number | null;
  en: string;
  zh: string;
  skeleton: string;
  drills: ApiSentenceDrill[];
  audioUrl: string | null;
  chunks: Array<{
    lessonId: string;
    chunkId: string;
    order: number;
    chunk: ApiChunk;
    uiState: ApiUiState;
  }>;
};

export type ApiSentenceTrack = {
  id: string;
  title: string;
  circle: ApiCircle;
  friendId: string;
  totalLessons: number;
  sortOrder: number;
  recommended?: boolean;
  friend: {
    id: string;
    name: string;
    initial: string;
    roleLabel: string;
    accent: ApiAccent;
    gender?: ApiGender;
    voicePreset?: string;
  };
  userProgress: {
    isActive: boolean;
    currentLessonNo: number;
    drillsDone: number[];
    drillsByLesson?: Record<string, number[]>;
    completedLessonsCount?: number;
  };
  lessons: ApiSentenceLesson[];
};

export type ApiDailySentencesResponse = {
  activeTrackId: string | null;
  tracks: ApiSentenceTrack[];
};

export type ApiReadingParagraph = {
  en: string;
  zh: string;
  audioUrl?: string | null;
};

export type ApiReadingItem = {
  id: string;
  date: string;
  order: number;
  num: string;
  category: string;
  durationMin: number;
  enTitle: string;
  zhTitle: string;
  paragraphs: ApiReadingParagraph[];
  audioUrl: string | null;
  isRead: boolean;
  readAt: string | null;
  matchedChunkForms?: string[];
  practiceFriendId?: string | null;
  chunks: Array<{
    readingId: string;
    chunkId: string;
    chunk: ApiChunk;
    uiState: ApiUiState;
  }>;
};

export type ApiDailyReadingsResponse = {
  date: string | null;
  total: number;
  readCount: number;
  playlistIds: string[];
  hasMoreUnread?: boolean;
  canLoadMore?: boolean;
  addedCount?: number;
  items: ApiReadingItem[];
};

export type ApiUserChunkItem = {
  id: string;
  chunkId: string;
  uiState: ApiUiState;
  voiceMastered: boolean;
  lastInputMode: ApiInputMode | null;
  fadingStage: number;
  exposureCount: number;
  activeUseCount: number;
  voiceUseCount: number;
  sourceType: ApiLearnSource | null;
  sourceLabel: string | null;
  masteredAt: string | null;
  reservedAt: string | null;
  practiceQueueKind?: 'WORD' | 'SENTENCE' | null;
  practiceQueuedAt?: string | null;
  practiceDoneAt?: string | null;
  chunk: ApiChunk;
};

export type ApiChunksResponse = {
  stats: ApiNotebookStats;
  total: number;
  items: ApiUserChunkItem[];
  starterSuggestions?: ApiChunk[];
};

export type ApiMessageHit = {
  id: string;
  chunkId: string;
  level?: 'LOCAL' | 'SEMANTIC';
  inputMode?: ApiInputMode;
  scaffoldAssisted?: boolean;
  matchedText: string | null;
  chunk?: {
    id: string;
    canonicalForm: string;
    zh: string;
  };
};

export type ApiMessage = {
  id: string;
  conversationId: string;
  sender: 'USER' | 'FRIEND' | 'EVA' | 'SYSTEM';
  type: 'TEXT' | 'VOICE' | 'SYSTEM_TIP' | 'ARCHIVE_BAR' | 'SCENE_BRIEF';
  textEn: string | null;
  textZh: string | null;
  audioUrl: string | null;
  durationSec: number | null;
  speechRate: number | null;
  inputMode: ApiInputMode | null;
  usedCantSay: boolean;
  cantSayLevel: number | null;
  scaffoldAssisted: boolean;
  blockedChinese: boolean;
  helpTapped: boolean;
  inlineUpgrade?: ApiInlineUpgrade | null;
  linkingTip?: ApiLinkingTip | null;
  createdAt: string;
  hits?: ApiMessageHit[];
};

export type ApiConversation = {
  id: string;
  userId: string;
  friendId: string;
  status: 'ACTIVE' | 'ARCHIVED';
  isTemp: boolean;
  archivedAt: string | null;
  isFirstSession: boolean;
  subtitlesExpanded: boolean;
  noHelpStreak: number;
  firstRoundGrade: 'VOICE_SMOOTH' | 'NEEDED_HELP' | null;
  speechRate: number;
  shortReplies: boolean;
  starterChunkId: string | null;
  sceneBrief?: ApiSceneBrief | null;
  roundCount: number;
  evaReviewDueRound: number;
  evaReviewedAt: string | null;
  unreadCount: number;
  lastPreview: string | null;
  lastMessageAt: string | null;
  friend: ApiFriend;
  starterChunk?: ApiChunk | null;
  messages?: ApiMessage[];
};

export type ApiInlineUpgrade = {
  phrase: string;
  nativeSentence: string;
  tipZh: string;
};

export type ApiLinkingTip = {
  snippet: string;
  soundHint: string;
  explainZh: string;
};

export type ApiTranslateIntentOption = {
  label: string;
  en: string;
  zh: string;
};

export type ApiTranslateIntentResponse = {
  conversationId: string;
  intentZh: string;
  mode: 'live' | 'mock';
  chunk: { en: string; zh: string };
  options: ApiTranslateIntentOption[];
};

export type ApiSendMessageResponse = {
  blockedChinese: boolean;
  chineseRatio?: number;
  evaTip?: string;
  suggestCantSay?: boolean;
  userMessage: ApiMessage;
  tipMessage?: ApiMessage;
  friendMessage: ApiMessage | null;
  extraFriendMessage?: ApiMessage | null;
  archiveBarMessage?: ApiMessage | null;
  hits: Array<{
    chunkId: string;
    canonicalForm: string;
    matchedText: string;
    voicePromoted: boolean;
    inputMode: ApiInputMode;
    scaffoldAssisted: boolean;
  }>;
  semanticHits: Array<{
    chunkId: string;
    canonicalForm: string;
    matchedText: string;
  }>;
  inlineUpgrade?: ApiInlineUpgrade | null;
  roundCount?: number;
  speechRate?: number;
  shortReplies?: boolean;
  subtitlesExpanded?: boolean;
  archived: boolean;
  evaReview: {
    id: string;
    youSaid: string;
    nativeSays: string;
    recommendedPhrase?: string | null;
    comment: string | null;
    storySummary: string | null;
  } | null;
  nextDayFollowup: ApiProactiveItem | null;
  evaReviewPending: boolean;
  enrichmentPending?: boolean;
  personaUpdated?: boolean;
  updatedUser?: ApiUser | null;
};

export type ApiPostTurnEnrichmentResponse = {
  status: 'pending' | 'ready';
  inlineUpgrade: ApiInlineUpgrade | null;
  semanticHits: Array<{
    chunkId: string;
    canonicalForm: string;
    matchedText: string;
  }>;
  evaReview: {
    id: string;
    youSaid: string;
    nativeSays: string;
    recommendedPhrase?: string | null;
    comment: string | null;
    storySummary: string | null;
  } | null;
  nextDayFollowup: ApiProactiveItem | null;
  personaUpdated?: boolean;
  updatedUser?: ApiUser | null;
};

export type ApiCantSayOption = {
  level: 1 | 2 | 3;
  label: string;
  stanceZh?: string;
  en: string;
  zh: string;
  chunkId: string | null;
  targetPhrase: string | null;
  highlightPhrase: string | null;
  scaffoldEn?: string | null;
};

export type ApiCantSayResponse = {
  conversationId: string;
  fadingApplied: boolean;
  mode: 'live' | 'mock';
  recommendedLevel: 1 | 2 | 3;
  options: ApiCantSayOption[];
};

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function resolveAudioUrl(audioUrl?: string | null): string | undefined {
  if (!audioUrl) return undefined;
  if (/^https?:\/\//i.test(audioUrl)) return audioUrl;
  return `${API_BASE_URL}${audioUrl.startsWith('/') ? '' : '/'}${audioUrl}`;
}

async function request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    userId?: string;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': options.userId ?? authUserId,
        ...(authToken && !options.userId ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal,
    });
    const text = await res.text();
    const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok) {
      const code = typeof data.error === 'string' ? data.error : 'HTTP_ERROR';
      const msg = typeof data.message === 'string' ? data.message : `请求失败 (${res.status})`;
      throw new ApiError(res.status, code, msg);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  getHealth: () =>
    request<{ ok: boolean; database: boolean; redis: boolean }>('/health'),

  login: (body: { inviteCode?: string; phone?: string; nickname?: string }) =>
    request<{ user: ApiUser; token: string; userId?: string }>('/api/auth/login', {
      method: 'POST',
      body,
    }),

  getUserMe: () => request<ApiUserMeResponse>('/api/user/me'),

  getHome: () => request<ApiHomeResponse>('/api/home'),

  submitOnboarding: (body: {
    focusCircle: ApiCircle;
    speakLevel?: ApiSpeakLevel;
    englishName: string;
    personaType: ApiPersonaType;
    interests: string[];
    customInterest?: string;
    personaBio?: string;
    micPermissionAsked?: boolean;
    micPermissionGranted?: boolean;
    sandboxMastered?: boolean;
    sandboxInputMode?: ApiInputMode;
    starterFriendId?: string;
  }) =>
    request<{
      user: ApiUser;
      starter: ApiCircleStarter;
      firstConversation: ApiConversation;
      fullListUnlockAt: string;
    }>('/api/user/onboarding', { method: 'POST', body }),

  resetOnboarding: () =>
    request<{ ok: boolean }>('/api/user/reset-onboarding', { method: 'POST', body: {} }),

  updatePreferences: (body: {
    nickname?: string;
    avatarInitial?: string;
    focusCircle?: ApiCircle;
    speakLevel?: ApiSpeakLevel;
    englishName?: string | null;
    personaType?: ApiPersonaType | null;
    interests?: string[];
    personaBio?: string | null;
    basicProfile?: ApiBasicProfile;
    globalMemory?: string | null;
    reminderEnabled?: boolean;
    reminderTime?: string;
    reminderTimes?: string[];
    dndEnabled?: boolean;
    dndStart?: string;
    dndEnd?: string;
    theme?: ApiThemePref;
    micPermissionGranted?: boolean;
  }) => request<{ user: ApiUser }>('/api/user/preferences', { method: 'PATCH', body }),

  getFriends: () =>
    request<ApiFriendsResponse>('/api/friends?includeTeacher=true&includeTemp=true'),

  getFriendDetail: (id: string) =>
    request<{ friend: ApiFriend; activeConversation: { id: string } | null }>(
      `/api/friends/${encodeURIComponent(id)}`,
    ),

  getDailyWords: () => request<ApiDailyWordsResponse>('/api/daily/words'),

  rateDailyWord: (dailyWordId: string, rating: ApiWordRating) =>
    request<{ dailyWordId: string; rating: ApiWordRating }>(
      `/api/daily/words/${encodeURIComponent(dailyWordId)}/rate`,
      { method: 'POST', body: { rating } },
    ),

  getDailySentences: () => request<ApiDailySentencesResponse>('/api/daily/sentences'),

  activateSentenceTrack: (trackId: string, lessonNo?: number) =>
    request<{ userTrack: { trackId: string; currentLessonNo: number } }>(
      `/api/daily/sentences/tracks/${encodeURIComponent(trackId)}/activate`,
      { method: 'POST', body: lessonNo ? { lessonNo } : {} },
    ),

  saveSentenceDrills: (trackId: string, drillsDone: number[], lessonNo?: number) =>
    request<{ userTrack: { trackId: string; drillsDone: number[] }; drillsDone?: number[]; drillsByLesson?: Record<string, number[]> }>(
      `/api/daily/sentences/tracks/${encodeURIComponent(trackId)}/drills`,
      { method: 'POST', body: { drillsDone, ...(lessonNo ? { lessonNo } : {}) } },
    ),

  evaluateSentenceDrill: (body: {
    trackId: string;
    lessonNo: number;
    drillIndex: number;
    spoken: string;
    targetEn: string;
    promptZh: string;
    skeleton?: string;
    keyPhrases?: string[];
  }) =>
    request<ApiDrillEvalResponse>('/api/daily/sentences/evaluate-drill', {
      method: 'POST',
      body,
      timeoutMs: AI_REQUEST_TIMEOUT_MS,
    }),

  getDailyReadings: () => request<ApiDailyReadingsResponse>('/api/daily/readings'),

  loadMoreDailyReadings: () =>
    request<ApiDailyReadingsResponse>('/api/daily/readings/more', { method: 'POST', body: {} }),

  markReadingRead: (readingId: string) =>
    request<{ userReading: { readingId: string; readAt: string } }>(
      `/api/daily/readings/${encodeURIComponent(readingId)}/read`,
      { method: 'POST', body: {} },
    ),

  getChunks: (filter?: 'all' | 'reserve' | 'mastered') =>
    request<ApiChunksResponse>(`/api/chunks${filter ? `?filter=${filter}` : ''}`),

  finishSentencePractice: (chunkId: string) =>
    request<{ ok: boolean }>(`/api/chunks/${encodeURIComponent(chunkId)}/finish-sentence-practice`, {
      method: 'POST',
      body: {},
    }),

  collectChunk: (body: {
    chunkId?: string;
    canonicalForm?: string;
    replySentenceZh?: string;
    sourceType: ApiLearnSource;
    sourceLabel?: string;
  }) =>
    request<{ stats: ApiNotebookStats; newlyReserved: boolean; userChunk: { chunk: ApiChunk } }>('/api/chunks/collect', {
      method: 'POST',
      body,
    }),

  lookupChunk: (query: string) =>
    request<{ chunk: ApiChunk; uiState: ApiUiState; voiceMastered: boolean }>(
      `/api/chunks/dictionary/${encodeURIComponent(query)}`,
    ),

  removeChunk: (chunkId: string) =>
    request<{ ok: boolean; chunkId: string; stats: ApiNotebookStats }>(
      `/api/chunks/${encodeURIComponent(chunkId)}`,
      { method: 'DELETE' },
    ),

  getConversations: () =>
    request<{ conversations: ApiConversation[] }>('/api/conversations'),

  openConversation: (
    friendId: string,
    opts?: {
      forceNew?: boolean;
      isFirstSession?: boolean;
      starterChunkId?: string;
      starterChunkIds?: string[];
      practiceContext?: ApiPracticeContext;
    },
  ) =>
    request<{ conversation: ApiConversation }>('/api/conversations', {
      method: 'POST',
      body: { friendId, ...opts },
      timeoutMs: opts?.practiceContext ? AI_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS,
    }),

  getConversation: (conversationId: string) =>
    request<{ conversation: ApiConversation }>(
      `/api/conversations/${encodeURIComponent(conversationId)}`,
    ),

  sendChatMessage: (
    conversationId: string,
    body: {
      inputMode: ApiInputMode;
      text?: string;
      audioBase64?: string;
      audioFormat?: 'wav' | 'mp3' | 'm4a' | 'pcm' | 'ogg';
      durationSec?: number;
      usedCantSay?: boolean;
      cantSayLevel?: number;
      scaffoldAssisted?: boolean;
      awaitEva?: boolean;
    },
  ) =>
    request<ApiSendMessageResponse>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
      { method: 'POST', body, timeoutMs: CHAT_REQUEST_TIMEOUT_MS },
    ),

  getPostTurnEnrichment: (conversationId: string, messageId: string) =>
    request<ApiPostTurnEnrichmentResponse>(
      `/api/conversations/${encodeURIComponent(conversationId)}/post-turn?messageId=${encodeURIComponent(messageId)}`,
    ),

  markConversationRead: (conversationId: string) =>
    request<{ ok: boolean; id: string }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/read`,
      { method: 'POST', body: {} },
    ),

  archiveConversation: (conversationId: string) =>
    request<{ ok: boolean; id: string }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/archive`,
      { method: 'POST', body: {} },
    ),

  tapMessageHelp: (conversationId: string, messageId: string) =>
    request<{
      messageId: string;
      textEn: string | null;
      textZh: string | null;
      replayRate: number;
      linkingTip?: ApiLinkingTip | null;
    }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/help`,
      { method: 'POST', body: {}, timeoutMs: AI_REQUEST_TIMEOUT_MS },
    ),

  getCantSayHints: (conversationId: string) =>
    request<ApiCantSayResponse>(
      `/api/conversations/${encodeURIComponent(conversationId)}/cant-say`,
      { method: 'POST', body: {}, timeoutMs: AI_REQUEST_TIMEOUT_MS },
    ),

  translateIntent: (conversationId: string, intentZh: string) =>
    request<ApiTranslateIntentResponse>(
      `/api/conversations/${encodeURIComponent(conversationId)}/translate-intent`,
      { method: 'POST', body: { intentZh }, timeoutMs: AI_REQUEST_TIMEOUT_MS },
    ),

  transcribeAudio: (body: {
    audioBase64?: string;
    format?: 'wav' | 'mp3' | 'm4a' | 'pcm' | 'ogg';
    sampleRate?: number;
    mockHintText?: string;
    friendId?: string;
  }) =>
    request<{
      mode: 'live' | 'mock';
      text: string;
      confidence: number;
      durationSec: number;
      latencyMs: number;
    }>('/api/speech/asr', { method: 'POST', body, timeoutMs: AI_REQUEST_TIMEOUT_MS }),

  synthesizeTts: (body: {
    text: string;
    friendId?: string;
    voicePreset?: string;
    accent?: ApiAccent;
    gender?: ApiGender;
    speechRate?: number;
  }) =>
    request<{
      mode: 'live' | 'mock';
      audioUrl: string | null;
      mockAudio: boolean;
      durationSec: number;
    }>('/api/speech/tts', { method: 'POST', body }),

  getPendingProactive: () =>
    request<{ items: ApiProactiveItem[] }>('/api/proactive/pending'),

  deliverProactive: (proactiveId?: string) =>
    request<{ delivered: ApiDeliveredProactive[] }>(
      '/api/proactive/deliver',
      { method: 'POST', body: proactiveId ? { proactiveId } : {} },
    ),

  pulseProactive: (body: {
    trigger: 'CHAT_MOMENTUM' | 'STUDY_WARM' | 'DIRECTOR_REVIEW' | 'APP_OPEN' | 'HOME_PULSE';
    excludeFriendId?: string;
    referrerFriendId?: string;
    focusChunkId?: string;
  }) =>
    request<{ delivered: ApiDeliveredProactive[]; scheduledPush: ApiProactiveItem[] }>(
      '/api/proactive/pulse',
      { method: 'POST', body },
    ),
};
