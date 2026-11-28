import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform, useColorScheme } from 'react-native';
import {
  api,
  DEMO_USER_ID,
  getAuthUserId,
  setAuthToken,
  setAuthUserId,
  type ApiBasicProfile,
  type ApiChunk,
  type ApiCircle,
  type ApiCircleStarter,
  type ApiConversation,
  type ApiDailyWordItem,
  type ApiFriend,
  type ApiInlineUpgrade,
  type ApiLearnSource,
  type ApiNotebookStats,
  type ApiPersonaType,
  type ApiProactiveItem,
  type ApiReadingItem,
  type ApiSendMessageResponse,
  type ApiSentenceTrack,
  type ApiSpeakLevel,
  type ApiThemePref,
  type ApiUser,
  type ApiUserMeResponse,
} from './api';
import { useMedia } from './media';
import {
  freshProgress,
  hasNewLearningItems,
  mapApiChunksToNotes,
  mapApiConversationToChat,
  mapApiMessage,
  normalizeReminderTimes,
  queuedSentences,
  type Chat,
  type LearningPage,
  type Message,
  type Progress,
} from './progress';
import { darkTheme, lightTheme, type Theme } from './theme/tokens';
import { navigationRef } from './navigation';

const STORE = 'ktalk.progress.v2';
const AUTH_STORE = 'ktalk.auth.v1';
const AUTH_TOKEN_STORE = 'ktalk.auth.token.v1';
const CATALOG_STORE = 'ktalk.catalog.v1';

type UserPrefsPatch = {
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
};

export type IncomingBanner = {
  friendId: string;
  name: string;
  initial: string;
  roleLabel: string;
  preview: string;
  previewZh?: string | null;
  durationSec?: number | null;
};

export type MomentumParams = {
  trigger: 'CHAT_MOMENTUM' | 'STUDY_WARM' | 'DIRECTOR_REVIEW' | 'APP_OPEN' | 'HOME_PULSE';
  excludeFriendId?: string;
  referrerFriendId?: string;
  focusChunkId?: string;
};

type Session = {
  progress: Progress;
  update: (apply: (old: Progress) => Progress) => Progress;
  theme: Theme;
  dark: boolean;
  isFullListUnlocked: boolean;
  now: number;
  loaded: boolean;
  backendOnline: boolean;
  toast: string;
  announce: (text: string) => void;
  incomingBanner: IncomingBanner | null;
  dismissBanner: () => void;
  markMomentum: (params: MomentumParams) => void;
  consumeMomentum: () => MomentumParams | null;
  triggerProactivePulse: (params: MomentumParams) => Promise<void>;
  media: ReturnType<typeof useMedia>;
  serverUser: ApiUser | null;
  authUserId: string;
  switchAccount: (userId: string, token?: string | null) => Promise<boolean>;
  serverStats: ApiNotebookStats;
  friends: ApiFriend[];
  people: ApiFriend[];
  friendsById: Record<string, ApiFriend>;
  recommendedFriendIds: string[];
  defaultFriendId: string | null;
  evaPinnedPreview: string;
  startersByCircle: Partial<Record<ApiCircle, ApiCircleStarter>>;
  chunksByForm: Record<string, ApiChunk>;
  dailyWords: ApiDailyWordItem[];
  dailyWordsMeta: {
    recommendedGoal: number;
    activeTrackTitle: string | null;
    activeFriendId: string | null;
  };
  starterSuggestions: ApiChunk[];
  tracks: ApiSentenceTrack[];
  readings: ApiReadingItem[];
  readingsMeta: { hasMoreUnread: boolean; canLoadMore: boolean };
  learningItems: Record<LearningPage, string[]>;
  refreshAll: () => Promise<void>;
  refreshHome: () => Promise<void>;
  refreshDailyWords: () => Promise<void>;
  refreshSentences: () => Promise<void>;
  refreshReadings: () => Promise<void>;
  loadMoreReadings: () => Promise<void>;
  refreshChunks: () => Promise<void>;
  syncChatFromServer: (friendId: string, conversationId?: string) => Promise<Chat | null>;
  collectPhrase: (phrase: string, sourceType: ApiLearnSource, sourceLabel: string, replySentenceZh?: string) => void;
  removeNotePhrase: (phrase: string, chunkId?: string) => Promise<void>;
  attachMessageEnrichment: (
    friendId: string,
    messageId: string,
    patch: {
      inlineUpgrade?: ApiInlineUpgrade | null;
      evaReview?: boolean;
      nextDayFollowup?: ApiProactiveItem | null;
      personaUpdated?: boolean;
      updatedUser?: ApiUser | null;
    },
  ) => void;
  registerChunks: (list: ApiChunk[]) => void;
  updateUserPrefs: (patch: UserPrefsPatch) => Promise<boolean>;
  applyOnboardingResult: (res: {
    user: ApiUser;
    starter: ApiCircleStarter;
    firstConversation: ApiConversation;
  }) => void;
  resetOnboardingState: () => Promise<void>;
  applySendMessageResult: (
    friendId: string,
    conversationId: string,
    res: ApiSendMessageResponse,
    localUri?: string,
  ) => void;
};

const emptyStats: ApiNotebookStats = {
  reserveTotal: 0,
  masteredTotal: 0,
  voiceMasteredTotal: 0,
  streakDays: 0,
  celebrationText: '',
};

const Context = createContext<Session | null>(null);
const ThemeOverrideContext = createContext<'dark' | 'light' | null>(null);
const followupId = 'ktalk-first-followup';
const reminderIdPrefix = 'ktalk-daily-reminder';
const nativeNotifications = Platform.OS === 'ios' || Platform.OS === 'android';
let reminderOpQueue: Promise<void> = Promise.resolve();

function enqueueReminderOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = reminderOpQueue.then(fn, fn);
  reminderOpQueue = next.then(() => undefined, () => undefined);
  return next;
}

if (nativeNotifications) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false,
    }),
  });
}

async function notificationsAllowed(ask: boolean) {
  if (!nativeNotifications) return false;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('ktalk', { name: '开聊口语', importance: Notifications.AndroidImportance.DEFAULT });
  }
  const permission = await Notifications.getPermissionsAsync();
  if (permission.granted || permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) return true;
  return ask && permission.canAskAgain && (await Notifications.requestPermissionsAsync()).granted;
}

export type NotificationPermStatus = 'granted' | 'denied' | 'undetermined' | 'unsupported';

export async function getNotificationPermissionStatus(): Promise<NotificationPermStatus> {
  if (!nativeNotifications) return 'unsupported';
  const permission = await Notifications.getPermissionsAsync();
  if (permission.granted || permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) {
    return 'granted';
  }
  return permission.canAskAgain ? 'undetermined' : 'denied';
}

async function cancelAllDailyRemindersInternal() {
  await Notifications.cancelScheduledNotificationAsync(reminderIdPrefix).catch(() => undefined);
  const existing = await Notifications.getAllScheduledNotificationsAsync().catch(() => []);
  for (const req of existing) {
    const id = req.identifier;
    if (id === reminderIdPrefix || id.startsWith(`${reminderIdPrefix}-`)) {
      await Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined);
    }
  }
}

function reminderBodyForHour(hour: number): string {
  if (hour < 10) return '早安，花 1 分钟开口热个身？';
  if (hour < 15) return '午休碎片时间，和海外好友聊两句英语吧';
  if (hour < 20) return '下班换个频道，挑句地道表达说出口';
  return '睡前 3 分钟轻量开口，保持语感不断档';
}

export async function cancelDailyReminder() {
  if (!nativeNotifications) return;
  await enqueueReminderOp(() => cancelAllDailyRemindersInternal());
}

export async function scheduleDailyReminders(times: string[], ask = true): Promise<boolean> {
  const normalized = normalizeReminderTimes(times);
  if (!await notificationsAllowed(ask)) return false;
  await enqueueReminderOp(async () => {
    await cancelAllDailyRemindersInternal();
    for (const time of normalized) {
      const [hour, minute] = time.split(':').map(Number);
      await Notifications.scheduleNotificationAsync({
        identifier: `${reminderIdPrefix}-${time}`,
        content: { title: '开聊口语', body: reminderBodyForHour(hour) },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute, channelId: 'ktalk' },
      });
    }
  });
  return true;
}

export async function dailyReminder(value: string) {
  return scheduleDailyReminders([value], true);
}

async function syncPushNotifications(
  items: ApiProactiveItem[],
  friendMap: Record<string, ApiFriend>,
  ask: boolean,
  replaceExisting = true,
) {
  if (!await notificationsAllowed(ask)) return;
  const upcoming = items
    .filter((item) => item.status === 'SCHEDULED' && new Date(item.scheduledAt).getTime() > Date.now())
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime())
    .slice(0, 2);

  const desiredIds = new Set(
    upcoming.map((item) => item.localNotificationId || `ktalk-push-${item.id}`),
  );

  if (replaceExisting) {
    const existing = await Notifications.getAllScheduledNotificationsAsync().catch(() => []);
    for (const req of existing) {
      const id = req.identifier;
      if ((id.startsWith('ktalk-push-') || id === followupId) && !desiredIds.has(id)) {
        await Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined);
      }
    }
  }

  for (const item of upcoming) {
    const due = new Date(item.scheduledAt).getTime();
    const person = friendMap[item.friendId];
    const name = item.friend?.name ?? person?.name;
    const roleLabel = item.friend?.roleLabel ?? person?.roleLabel;
    const title = name ? (roleLabel ? `${name} · ${roleLabel}` : name) : '开聊口语';
    const body = item.messageEn ?? person?.openerEn ?? 'New voice message waiting for you';
    const identifier = item.localNotificationId || `ktalk-push-${item.id}`;
    await Notifications.cancelScheduledNotificationAsync(identifier).catch(() => undefined);
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: { title, body, data: { friendId: item.friendId } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(due), channelId: 'ktalk' },
    });
  }
}

function mapSpeakLevel(level: ApiSpeakLevel | null): 'stuck' | 'stiff' | 'zero' {
  if (level === 'STIFF') return 'stiff';
  if (level === 'ZERO') return 'zero';
  return 'stuck';
}

function mapThemePref(pref: ApiThemePref): 'system' | 'light' | 'dark' {
  if (pref === 'LIGHT') return 'light';
  if (pref === 'DARK') return 'dark';
  return 'system';
}

function isOnboarded(user: ApiUser): boolean {
  return Boolean(user.speakLevel || user.fullListUnlockAt || user.firstSessionDoneAt);
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [progress, setProgress] = useState(freshProgress);
  const [loaded, setLoaded] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);
  const [toast, setToast] = useState('');
  const [incomingBanner, setIncomingBanner] = useState<IncomingBanner | null>(null);
  const [now, setNow] = useState(Date.now);
  const [authUserId, setAuthUserState] = useState<string>(() => getAuthUserId());
  const [serverUser, setServerUser] = useState<ApiUser | null>(null);
  const [serverStats, setServerStats] = useState<ApiNotebookStats>(emptyStats);
  const [isFullListUnlocked, setIsFullListUnlocked] = useState(false);
  const [evaPinnedPreview, setEvaPinnedPreview] = useState('');
  const [people, setPeople] = useState<ApiFriend[]>([]);
  const [recommendedFriendIds, setRecommendedFriendIds] = useState<string[]>([]);
  const [startersByCircle, setStartersByCircle] = useState<Partial<Record<ApiCircle, ApiCircleStarter>>>({});
  const [chunksByForm, setChunksByForm] = useState<Record<string, ApiChunk>>({});
  const [dailyWords, setDailyWords] = useState<ApiDailyWordItem[]>([]);
  const [dailyWordsMeta, setDailyWordsMeta] = useState<{
    recommendedGoal: number;
    activeTrackTitle: string | null;
    activeFriendId: string | null;
  }>({ recommendedGoal: 12, activeTrackTitle: null, activeFriendId: null });
  const [starterSuggestions, setStarterSuggestions] = useState<ApiChunk[]>([]);
  const [tracks, setTracks] = useState<ApiSentenceTrack[]>([]);
  const [readings, setReadings] = useState<ApiReadingItem[]>([]);
  const [readingsMeta, setReadingsMeta] = useState({ hasMoreUnread: false, canLoadMore: false });
  const learningItems = useMemo(() => ({
    Words: dailyWords.map(word => `${word.date}:${word.chunkId}`),
    Sentences: [
      ...tracks.flatMap(track => track.lessons.map(lesson => lesson.id)),
      ...queuedSentences(progress.notes).map(phrase => `collected:${phrase}`),
    ],
    Reading: readings.map(article => `${article.date}:${article.id}`),
    Notes: Object.keys(progress.notes),
  }), [dailyWords, tracks, readings, progress.notes]);

  const system = useColorScheme();
  const state = useRef(progress);
  const write = useRef(Promise.resolve());
  const queuedToast = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queuedBanner = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingMomentumRef = useRef<MomentumParams | null>(null);
  const pulseInFlightRef = useRef(false);
  const lastPulseAtRef = useRef(0);
  const media = useMedia();

  const update = useCallback((apply: (old: Progress) => Progress) => {
    const old = state.current;
    const next = apply(old);
    if (old === next) return next;
    state.current = next;
    setProgress(next);
    write.current = write.current.catch(() => undefined).then(() => AsyncStorage.setItem(STORE, JSON.stringify(next)))
      .catch(() => { setToast('本机存储暂时不可用'); });
    return next;
  }, []);

  const announce = useCallback((text: string) => {
    if (queuedToast.current) clearTimeout(queuedToast.current);
    setToast(text);
    queuedToast.current = setTimeout(() => setToast(''), 2450);
  }, []);

  const dismissBanner = useCallback(() => {
    if (queuedBanner.current) clearTimeout(queuedBanner.current);
    setIncomingBanner(null);
  }, []);

  const showIncomingBanner = useCallback((banner: IncomingBanner) => {
    if (queuedBanner.current) clearTimeout(queuedBanner.current);
    setIncomingBanner(banner);
    if (Platform.OS !== 'web') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    }
    queuedBanner.current = setTimeout(() => setIncomingBanner(null), 4800);
  }, []);

  const markMomentum = useCallback((params: MomentumParams) => {
    pendingMomentumRef.current = params;
  }, []);

  const consumeMomentum = useCallback(() => {
    const next = pendingMomentumRef.current;
    pendingMomentumRef.current = null;
    return next;
  }, []);

  const registerChunks = useCallback((list: ApiChunk[]) => {
    if (!list.length) return;
    setChunksByForm((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const c of list) {
        const key = c.canonicalForm.toLowerCase();
        if (
          !next[key] ||
          next[key].audioUrl !== c.audioUrl ||
          next[key].exampleAudioUrl !== c.exampleAudioUrl ||
          next[key].zh !== c.zh
        ) {
          next[key] = c;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const friends = useMemo(() => people.filter((p) => p.kind === 'FRIEND'), [people]);
  const friendsById = useMemo(
    () => Object.fromEntries(people.map((person) => [person.id, person])),
    [people],
  );
  const defaultFriendId = useMemo(() => {
    const primary = progress.profile?.primaryFriend;
    if (primary && friendsById[primary]) return primary;
    const circle = progress.profile?.circle ?? serverUser?.focusCircle;
    if (circle && startersByCircle[circle]?.friendId) return startersByCircle[circle]!.friendId;
    return friends[0]?.id ?? null;
  }, [friends, friendsById, progress.profile?.circle, progress.profile?.primaryFriend, serverUser?.focusCircle, startersByCircle]);
  const friendsByIdRef = useRef(friendsById);
  friendsByIdRef.current = friendsById;
  const startersByCircleRef = useRef(startersByCircle);
  startersByCircleRef.current = startersByCircle;
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;

  const applyUserMe = useCallback((me: ApiUserMeResponse, starters?: Partial<Record<ApiCircle, ApiCircleStarter>>) => {
    setServerUser(me.user);
    setServerStats(me.stats);
    setIsFullListUnlocked(me.firstWeek.isFullListUnlocked);
    const starterMap = starters ?? {};
    const currentPrimary = state.current.profile?.primaryFriend;
    const primaryFriend =
      me.circleStarter?.friendId ??
      starterMap[me.user.focusCircle]?.friendId ??
      (currentPrimary && friendsByIdRef.current[currentPrimary] ? currentPrimary : undefined) ??
      Object.values(friendsByIdRef.current).find((f) => f.kind === 'FRIEND')?.id ??
      '';
    if (me.circleStarter?.chunk) {
      registerChunks([me.circleStarter.chunk]);
    }
    const nextReminderTimes = normalizeReminderTimes(
      me.user.reminderTimes,
      me.user.reminderTime || state.current.reminder,
    );
    const nextReminderEnabled = me.user.reminderEnabled ?? state.current.reminderEnabled;

    update((old) => ({
      ...old,
      theme: mapThemePref(me.user.theme),
      reminder: nextReminderTimes[0],
      reminderTimes: nextReminderTimes,
      reminderEnabled: nextReminderEnabled,
      dnd: me.user.dndEnabled,
      dndStart: me.user.dndStart || old.dndStart || '22:30',
      dndEnd: me.user.dndEnd || old.dndEnd || '07:30',
      firstReviewedAt: me.user.firstSessionDoneAt
        ? new Date(me.user.firstSessionDoneAt).getTime()
        : old.firstReviewedAt,
      profile: isOnboarded(me.user)
        ? {
            circle: me.user.focusCircle,
            level: mapSpeakLevel(me.user.speakLevel),
            startedAt: old.profile?.startedAt ?? new Date(me.user.fullListUnlockAt ?? Date.now()).getTime(),
            primaryFriend,
          }
        : null,
    }));
    if (nextReminderEnabled) {
      void scheduleDailyReminders(nextReminderTimes, false).catch(() => undefined);
    } else {
      void cancelDailyReminder().catch(() => undefined);
    }
  }, [registerChunks, update]);

  const refreshChunks = useCallback(async () => {
    try {
      const res = await api.getChunks();
      setBackendOnline(true);
      setServerStats(res.stats);
      setStarterSuggestions(res.starterSuggestions ?? []);
      registerChunks([...res.items.map((item) => item.chunk), ...(res.starterSuggestions ?? [])]);
      update((old) => ({ ...old, notes: mapApiChunksToNotes(res.items, old.notes) }));
    } catch {
      // 保持当前状态
    }
  }, [registerChunks, update]);

  const refreshDailyWords = useCallback(async () => {
    try {
      const res = await api.getDailyWords();
      setBackendOnline(true);
      setDailyWords(res.items);
      setDailyWordsMeta({
        recommendedGoal: res.recommendedGoal ?? res.items.length,
        activeTrackTitle: res.activeTrackTitle ?? null,
        activeFriendId: res.activeFriendId ?? null,
      });
      registerChunks(res.items.map((item) => item.chunk));
    } catch {
      // 保持当前状态
    }
  }, [registerChunks]);

  const refreshSentences = useCallback(async () => {
    try {
      const res = await api.getDailySentences();
      setBackendOnline(true);
      setTracks(res.tracks);
      const allChunks = res.tracks.flatMap((t) =>
        t.lessons.flatMap((l) => l.chunks.map((c) => c.chunk)),
      );
      registerChunks(allChunks);
      const drills: Record<string, boolean> = {};
      for (const t of res.tracks) {
        const byLesson = t.userProgress.drillsByLesson;
        if (byLesson && Object.keys(byLesson).length > 0) {
          for (const [lessonNoKey, list] of Object.entries(byLesson)) {
            for (const idx of list) {
              drills[`${t.id}:${lessonNoKey}:${idx}`] = true;
            }
          }
        } else {
          for (const idx of t.userProgress.drillsDone) {
            drills[`${t.id}:${t.userProgress.currentLessonNo}:${idx}`] = true;
          }
        }
      }
      update((old) => ({
        ...old,
        track: res.activeTrackId ?? old.track,
        drills: { ...old.drills, ...drills },
      }));
    } catch {
      // 保持当前状态
    }
  }, [registerChunks, update]);

  const applyReadingsResponse = useCallback((res: Awaited<ReturnType<typeof api.getDailyReadings>>) => {
    setBackendOnline(true);
    setReadings(res.items);
    setReadingsMeta({
      hasMoreUnread: Boolean(res.hasMoreUnread),
      canLoadMore: Boolean(res.canLoadMore),
    });
    const allChunks = res.items.flatMap((r) => r.chunks.map((c) => c.chunk));
    registerChunks(allChunks);
    const readMap: Record<number, boolean> = {};
    for (const r of res.items) {
      if (r.isRead) readMap[r.order] = true;
    }
    update((old) => ({ ...old, read: readMap }));
  }, [registerChunks, update]);

  const refreshReadings = useCallback(async () => {
    try {
      const res = await api.getDailyReadings();
      applyReadingsResponse(res);
    } catch {
      // 保持当前状态
    }
  }, [applyReadingsResponse]);

  const loadMoreReadings = useCallback(async () => {
    const res = await api.loadMoreDailyReadings();
    applyReadingsResponse(res);
  }, [applyReadingsResponse]);

  const refreshHome = useCallback(async () => {
    try {
      const [home, convRes, chunksRes] = await Promise.all([
        api.getHome(),
        api.getConversations(),
        api.getChunks(),
      ]);
      setBackendOnline(true);
      setIsFullListUnlocked(home.user.isFullListUnlocked);
      setEvaPinnedPreview(home.pinnedEva.lastPreview || home.pinnedEva.friend?.openerEn || '');
      setServerStats(chunksRes.stats);
      setStarterSuggestions(chunksRes.starterSuggestions ?? []);
      registerChunks([...chunksRes.items.map((item) => item.chunk), ...(chunksRes.starterSuggestions ?? [])]);
      update((old) => {
        const chats = { ...old.chats };
        for (const conv of convRes.conversations) {
          chats[conv.friendId] = mapApiConversationToChat(conv, chats[conv.friendId]);
        }
        return {
          ...old,
          notes: mapApiChunksToNotes(chunksRes.items, old.notes),
          chats,
          firstReviewedAt: home.user.firstSessionDone ? old.firstReviewedAt ?? Date.now() : old.firstReviewedAt,
        };
      });
    } catch {
      // 保持当前状态
    }
  }, [registerChunks, update]);

  const refreshAll = useCallback(async () => {
    const [me, friendsRes, convRes, chunksRes, wordsRes, sentencesRes, readingsRes, pendingRes] =
      await Promise.all([
        api.getUserMe(),
        api.getFriends(),
        api.getConversations(),
        api.getChunks(),
        api.getDailyWords(),
        api.getDailySentences(),
        api.getDailyReadings(),
        api.getPendingProactive().catch(() => ({ items: [] as ApiProactiveItem[] })),
      ]);

    setBackendOnline(true);
    setPeople(friendsRes.friends);
    setRecommendedFriendIds(friendsRes.recommendedIds ?? []);
    const friendMap = Object.fromEntries(friendsRes.friends.map((f) => [f.id, f]));
    friendsByIdRef.current = friendMap;
    const starterMap: Partial<Record<ApiCircle, ApiCircleStarter>> = {};
    for (const s of friendsRes.starters) {
      starterMap[s.circle] = s;
    }
    setStartersByCircle(starterMap);
    const evaConv = convRes.conversations.find((c) => c.friendId === 'eva');
    setEvaPinnedPreview(evaConv?.lastPreview || friendsRes.teacher?.openerEn || '');
    void AsyncStorage.setItem(
      CATALOG_STORE,
      JSON.stringify({
        people: friendsRes.friends,
        recommendedIds: friendsRes.recommendedIds ?? [],
        starters: friendsRes.starters,
        starterChunks: friendsRes.starterChunks ?? [],
      }),
    ).catch(() => undefined);

    setDailyWords(wordsRes.items);
    setDailyWordsMeta({
      recommendedGoal: wordsRes.recommendedGoal ?? wordsRes.items.length,
      activeTrackTitle: wordsRes.activeTrackTitle ?? null,
      activeFriendId: wordsRes.activeFriendId ?? null,
    });
    setStarterSuggestions(chunksRes.starterSuggestions ?? []);
    setTracks(sentencesRes.tracks);
    setReadings(readingsRes.items);
    setReadingsMeta({
      hasMoreUnread: Boolean(readingsRes.hasMoreUnread),
      canLoadMore: Boolean(readingsRes.canLoadMore),
    });

    const collectedChunks: ApiChunk[] = [
      ...friendsRes.starters.map((s) => s.chunk),
      ...(friendsRes.starterChunks ?? []),
      ...chunksRes.items.map((i) => i.chunk),
      ...(chunksRes.starterSuggestions ?? []),
      ...wordsRes.items.map((w) => w.chunk),
      ...sentencesRes.tracks.flatMap((t) => t.lessons.flatMap((l) => l.chunks.map((c) => c.chunk))),
      ...readingsRes.items.flatMap((r) => r.chunks.map((c) => c.chunk)),
    ];
    registerChunks(collectedChunks);
    applyUserMe(me, starterMap);

    const drills: Record<string, boolean> = {};
    for (const t of sentencesRes.tracks) {
      const byLesson = t.userProgress.drillsByLesson;
      if (byLesson && Object.keys(byLesson).length > 0) {
        for (const [lessonNoKey, list] of Object.entries(byLesson)) {
          for (const idx of list) {
            drills[`${t.id}:${lessonNoKey}:${idx}`] = true;
          }
        }
      } else {
        for (const idx of t.userProgress.drillsDone) {
          drills[`${t.id}:${t.userProgress.currentLessonNo}:${idx}`] = true;
        }
      }
    }
    const readMap: Record<number, boolean> = {};
    for (const r of readingsRes.items) {
      if (r.isRead) readMap[r.order] = true;
    }

    update((old) => {
      const chats = { ...old.chats };
      for (const conv of convRes.conversations) {
        chats[conv.friendId] = mapApiConversationToChat(conv, chats[conv.friendId]);
      }
      return {
        ...old,
        notes: mapApiChunksToNotes(chunksRes.items, old.notes),
        track: sentencesRes.activeTrackId ?? old.track,
        drills,
        read: readMap,
        chats,
      };
    });

    if (pendingRes.items.length > 0) {
      void syncPushNotifications(pendingRes.items, friendMap, false, true).catch(() => undefined);
    }
  }, [applyUserMe, registerChunks, update]);

  const triggerProactivePulse = useCallback(async (params: MomentumParams) => {
    if (!state.current.profile) return;
    const nowTs = Date.now();
    if (pulseInFlightRef.current || nowTs - lastPulseAtRef.current < 8000) return;
    pulseInFlightRef.current = true;
    lastPulseAtRef.current = nowTs;
    try {
      const res = await api.pulseProactive(params);
      if (res.delivered.length > 0) {
        await refreshHome();
        const latest = res.delivered[res.delivered.length - 1];
        showIncomingBanner({
          friendId: latest.friend.id,
          name: latest.friend.name,
          initial: latest.friend.initial,
          roleLabel: latest.friend.roleLabel,
          preview: latest.message.textEn,
          previewZh: latest.message.textZh,
          durationSec: latest.message.durationSec,
        });
      }
      if (res.scheduledPush.length > 0) {
        void syncPushNotifications(res.scheduledPush, friendsByIdRef.current, false, true).catch(() => undefined);
      }
    } catch {
      // 网络波动时静默跳过，不打扰用户
    } finally {
      pulseInFlightRef.current = false;
    }
  }, [refreshHome, showIncomingBanner]);

  const syncChatFromServer = useCallback(async (friendId: string, conversationId?: string): Promise<Chat | null> => {
    try {
      const id = conversationId ?? (await api.openConversation(friendId)).conversation.id;
      const detail = await api.getConversation(id);
      const conv = detail.conversation;
      setBackendOnline(true);
      if (conv.starterChunk) {
        registerChunks([conv.starterChunk]);
      }
      let mapped: Chat | null = null;
      update((old) => {
        mapped = mapApiConversationToChat(conv, old.chats[friendId]);
        return {
          ...old,
          firstChatId: old.firstChatId ?? (conv.isFirstSession ? friendId : null),
          chats: { ...old.chats, [friendId]: mapped },
          visited: { ...old.visited, [friendId]: true },
        };
      });
      return mapped;
    } catch {
      return conversationId ? null : state.current.chats[friendId] ?? null;
    }
  }, [registerChunks, update]);

  const collectPhrase = useCallback((phrase: string, sourceType: ApiLearnSource, sourceLabel: string, replySentenceZh?: string) => {
    void api.collectChunk({ canonicalForm: phrase, sourceType, sourceLabel, replySentenceZh })
      .then((res) => {
        const { chunk } = res.userChunk;
        registerChunks([chunk]);
        setServerStats(res.stats);
        void refreshChunks();
        if (replySentenceZh === undefined) void refreshDailyWords();
        announce(replySentenceZh === undefined ? '已加入每日单词' : '已加入每日句型');
      })
      .catch(() => {
        announce(replySentenceZh === undefined ? '这个词暂时没收下，请再试一次' : '这句暂未加入每日句型，可再按住回复重试');
      });
  }, [announce, refreshChunks, refreshDailyWords, registerChunks]);

  const removeNotePhrase = useCallback(async (phrase: string, chunkId?: string) => {
    const key = phrase.toLowerCase();
    const resolvedId = chunkId ?? chunksByForm[key]?.id;
    update((old) => {
      if (!old.notes[key]) return old;
      const nextNotes = { ...old.notes };
      delete nextNotes[key];
      return { ...old, notes: nextNotes };
    });
    if (resolvedId) {
      const res = await api.removeChunk(resolvedId);
      setServerStats(res.stats);
    }
  }, [chunksByForm, update]);

  const refreshFriends = useCallback(async () => {
    try {
      const friendsRes = await api.getFriends();
      setBackendOnline(true);
      setPeople(friendsRes.friends);
      setRecommendedFriendIds(friendsRes.recommendedIds ?? []);
      friendsByIdRef.current = Object.fromEntries(friendsRes.friends.map((f) => [f.id, f]));
      const starterMap: Partial<Record<ApiCircle, ApiCircleStarter>> = {};
      for (const s of friendsRes.starters) {
        starterMap[s.circle] = s;
      }
      setStartersByCircle(starterMap);
    } catch {
      // 保持当前状态
    }
  }, []);

  const attachMessageEnrichment = useCallback((
    friendId: string,
    messageId: string,
    patch: {
      inlineUpgrade?: ApiInlineUpgrade | null;
      evaReview?: boolean;
      nextDayFollowup?: ApiProactiveItem | null;
      personaUpdated?: boolean;
      updatedUser?: ApiUser | null;
    },
  ) => {
    if (patch.inlineUpgrade) {
      update((old) => {
        const chat = old.chats[friendId];
        if (!chat) return old;
        let changed = false;
        const messages = chat.messages.map((m) => {
          if (m.id !== messageId) return m;
          changed = true;
          return { ...m, inlineUpgrade: patch.inlineUpgrade };
        });
        if (!changed) return old;
        return {
          ...old,
          chats: { ...old.chats, [friendId]: { ...chat, messages } },
        };
      });
    }
    if (patch.nextDayFollowup) {
      void syncPushNotifications([patch.nextDayFollowup], friendsByIdRef.current, true, false).catch(() => undefined);
    }
    if (patch.updatedUser) {
      const nextUser = patch.updatedUser;
      setServerUser(nextUser);
      update((old) =>
        old.profile
          ? {
              ...old,
              profile: { ...old.profile, circle: nextUser.focusCircle },
            }
          : old,
      );
      void Promise.all([refreshFriends(), refreshDailyWords(), refreshSentences(), refreshReadings()]);
    } else if (patch.personaUpdated) {
      void api.getUserMe().then((me) => {
        setServerUser(me.user);
        setServerStats(me.stats);
      }).catch(() => undefined);
      void Promise.all([refreshFriends(), refreshDailyWords(), refreshSentences(), refreshReadings()]);
    }
    if (patch.evaReview) {
      update((old) => {
        const prevChat = old.chats[friendId];
        if (!prevChat?.isFirstSession || old.firstReviewedAt) return old;
        return { ...old, firstReviewedAt: Date.now() };
      });
      void refreshHome();
      void api.getUserMe().then((me) => {
        setServerUser(me.user);
        setServerStats(me.stats);
      }).catch(() => undefined);
    }
  }, [refreshDailyWords, refreshFriends, refreshHome, refreshReadings, refreshSentences, update]);

  const updateUserPrefs = useCallback(async (patch: UserPrefsPatch) => {
    const nextPrimaryFriend = patch.focusCircle
      ? startersByCircleRef.current[patch.focusCircle]?.friendId
      : undefined;
    const matchedTrackId = patch.focusCircle
      ? tracksRef.current.find((t) => t.circle === patch.focusCircle)?.id
      : undefined;
    const normalizedTimes = patch.reminderTimes
      ? normalizeReminderTimes(patch.reminderTimes)
      : patch.reminderTime
        ? normalizeReminderTimes([patch.reminderTime])
        : undefined;
    const apiPatch: UserPrefsPatch = {
      ...patch,
      ...(normalizedTimes
        ? { reminderTimes: normalizedTimes, reminderTime: normalizedTimes[0] }
        : {}),
    };

    setServerUser((prev) => (prev && !patch.basicProfile ? {
      ...prev,
      ...(patch.nickname !== undefined ? { nickname: patch.nickname } : {}),
      ...(patch.avatarInitial !== undefined ? { avatarInitial: patch.avatarInitial } : {}),
      ...(patch.focusCircle !== undefined ? { focusCircle: patch.focusCircle } : {}),
      ...(patch.speakLevel !== undefined ? { speakLevel: patch.speakLevel } : {}),
      ...(patch.englishName !== undefined ? { englishName: patch.englishName } : {}),
      ...(patch.interests !== undefined ? { interests: patch.interests } : {}),
      ...(patch.personaBio !== undefined ? { personaBio: patch.personaBio } : {}),
      ...(patch.globalMemory !== undefined ? { globalMemory: patch.globalMemory } : {}),
      ...(patch.reminderEnabled !== undefined ? { reminderEnabled: patch.reminderEnabled } : {}),
      ...(normalizedTimes
        ? { reminderTime: normalizedTimes[0], reminderTimes: normalizedTimes }
        : {}),
      ...(patch.dndEnabled !== undefined ? { dndEnabled: patch.dndEnabled } : {}),
      ...(patch.dndStart !== undefined ? { dndStart: patch.dndStart } : {}),
      ...(patch.dndEnd !== undefined ? { dndEnd: patch.dndEnd } : {}),
      ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
    } : prev));

    update((old) => ({
      ...old,
      ...(patch.theme ? { theme: mapThemePref(patch.theme) } : {}),
      ...(patch.reminderEnabled !== undefined ? { reminderEnabled: patch.reminderEnabled } : {}),
      ...(normalizedTimes
        ? { reminder: normalizedTimes[0], reminderTimes: normalizedTimes }
        : {}),
      ...(patch.dndEnabled !== undefined ? { dnd: patch.dndEnabled } : {}),
      ...(patch.dndStart ? { dndStart: patch.dndStart } : {}),
      ...(patch.dndEnd ? { dndEnd: patch.dndEnd } : {}),
      ...(!patch.basicProfile && (patch.focusCircle || patch.speakLevel) && old.profile
        ? {
            profile: {
              ...old.profile,
              ...(patch.focusCircle ? { circle: patch.focusCircle } : {}),
              ...(nextPrimaryFriend ? { primaryFriend: nextPrimaryFriend } : {}),
              ...(patch.speakLevel ? { level: mapSpeakLevel(patch.speakLevel) } : {}),
            },
            ...(matchedTrackId ? { track: matchedTrackId } : {}),
          }
        : {}),
    }));

    try {
      const res = await api.updatePreferences(apiPatch);
      setServerUser(res.user);
      const personaOrStudyChanged = Boolean(
        patch.focusCircle !== undefined ||
        patch.personaType !== undefined ||
        patch.speakLevel !== undefined ||
        patch.interests !== undefined ||
        patch.personaBio !== undefined ||
        patch.basicProfile !== undefined ||
        patch.globalMemory !== undefined,
      );
      if (personaOrStudyChanged) {
        const nextCircle = res.user.focusCircle;
        const resolvedTrackId = tracksRef.current.find((t) => t.circle === nextCircle)?.id;
        update((old) =>
          old.profile
            ? {
                ...old,
                profile: {
                  ...old.profile,
                  circle: nextCircle,
                  level: mapSpeakLevel(res.user.speakLevel),
                  primaryFriend: startersByCircleRef.current[nextCircle]?.friendId ?? old.profile.primaryFriend,
                },
                ...(resolvedTrackId ? { track: resolvedTrackId } : {}),
              }
            : old,
        );
        void Promise.all([
          refreshFriends(),
          refreshDailyWords(),
          refreshSentences(),
          refreshReadings(),
          refreshChunks(),
          refreshHome(),
        ]);
      }
      return true;
    } catch {
      announce('网络开小差了，设置暂未同步到服务端');
      return false;
    }
  }, [announce, refreshChunks, refreshDailyWords, refreshFriends, refreshHome, refreshReadings, refreshSentences, update]);

  const applyOnboardingResult = useCallback((res: {
    user: ApiUser;
    starter: ApiCircleStarter;
    firstConversation: ApiConversation;
  }) => {
    setServerUser(res.user);
    setBackendOnline(true);
    setIsFullListUnlocked(false);
    if (res.starter.chunk) registerChunks([res.starter.chunk]);
    const matchedTrackId = tracksRef.current.find((t) => t.circle === res.user.focusCircle)?.id;
    update((old) => {
      const chat = mapApiConversationToChat(res.firstConversation, old.chats[res.starter.friendId]);
      return {
        ...old,
        profile: {
          circle: res.user.focusCircle,
          level: mapSpeakLevel(res.user.speakLevel),
          startedAt: Date.now(),
          primaryFriend: res.starter.friendId,
        },
        ...(matchedTrackId ? { track: matchedTrackId } : {}),
        firstChatId: res.starter.friendId,
        chats: { ...old.chats, [res.starter.friendId]: chat },
        visited: { ...old.visited, [res.starter.friendId]: true },
      };
    });
    void Promise.all([refreshFriends(), refreshDailyWords(), refreshSentences(), refreshReadings(), refreshChunks()]);
  }, [refreshChunks, refreshDailyWords, refreshFriends, refreshReadings, refreshSentences, registerChunks, update]);

  const resetOnboardingState = useCallback(async () => {
    media.stop();
    setIncomingBanner(null);
    pendingMomentumRef.current = null;
    await api.resetOnboarding().catch(() => undefined);
    await AsyncStorage.removeItem(STORE).catch(() => undefined);
    const next = freshProgress();
    state.current = next;
    setProgress(next);
    setIsFullListUnlocked(false);
    void refreshAll().catch(() => undefined);
  }, [media, refreshAll]);

  const switchAccount = useCallback(async (userId: string, token?: string | null): Promise<boolean> => {
    const cleanId = userId.trim() || DEMO_USER_ID;
    const cleanToken = token?.trim() || null;
    media.stop();
    setIncomingBanner(null);
    pendingMomentumRef.current = null;
    setAuthUserId(cleanId);
    setAuthToken(cleanToken);
    setAuthUserState(cleanId);
    await AsyncStorage.setItem(AUTH_STORE, cleanId).catch(() => undefined);
    if (cleanToken) {
      await AsyncStorage.setItem(AUTH_TOKEN_STORE, cleanToken).catch(() => undefined);
    } else {
      await AsyncStorage.removeItem(AUTH_TOKEN_STORE).catch(() => undefined);
    }
    await AsyncStorage.removeItem(STORE).catch(() => undefined);
    const next = freshProgress();
    state.current = next;
    setProgress(next);
    setServerUser(null);
    setServerStats(emptyStats);
    setIsFullListUnlocked(false);
    await refreshAll();
    return Boolean(state.current.profile);
  }, [media, refreshAll]);

  const applySendMessageResult = useCallback((
    friendId: string,
    conversationId: string,
    res: ApiSendMessageResponse,
    localUri?: string,
  ) => {
    update((old) => {
      const prevChat = old.chats[friendId] ?? { messages: [], rounds: 0, noHelpStreak: 0 };
      const subs = res.subtitlesExpanded ?? prevChat.subtitlesExpanded ?? false;
      const newMessages: Message[] = [];
      const uMsg = mapApiMessage(res.userMessage, subs, localUri);
      if (uMsg) {
        if (res.hits.length > 0) {
          uMsg.hits = res.hits.map((h) => h.canonicalForm);
          uMsg.hitMastery = res.hits.some((h) => h.voicePromoted) ? 'voice' : 'warmup';
        }
        if (res.inlineUpgrade) {
          uMsg.inlineUpgrade = res.inlineUpgrade;
        }
        newMessages.push(uMsg);
      }
      if (res.friendMessage) {
        const fMsg = mapApiMessage(res.friendMessage, subs);
        if (fMsg) newMessages.push(fMsg);
      }
      if (res.extraFriendMessage) {
        const eMsg = mapApiMessage(res.extraFriendMessage, subs);
        if (eMsg) newMessages.push(eMsg);
      }
      const nextChat: Chat = {
        ...prevChat,
        conversationId,
        messages: [...prevChat.messages, ...newMessages],
        rounds: res.roundCount ?? prevChat.rounds + 1,
        speechRate: res.speechRate ?? prevChat.speechRate,
        slow: (res.speechRate ?? 1) < 1,
        subtitlesExpanded: subs,
        archived: res.archived,
        lastPreview: res.extraFriendMessage?.textEn ?? res.friendMessage?.textEn ?? prevChat.lastPreview,
        lastMessageAt: res.extraFriendMessage?.createdAt ?? res.friendMessage?.createdAt ?? new Date().toISOString(),
      };
      let notes = old.notes;
      if (localUri && res.userMessage.inputMode === 'VOICE' && res.hits.length > 0) {
        notes = { ...notes };
        const spokenAt = Date.now();
        for (const hit of res.hits) {
          const key = hit.canonicalForm.toLowerCase();
          const existing = notes[key];
          notes[key] = {
            ...existing,
            status: hit.voicePromoted || existing?.status === 'mastered' ? 'mastered' : 'learning',
            source: existing?.source ?? `和 ${friendsByIdRef.current[friendId]?.name ?? '好友'} 的聊天`,
            voiceMastered: hit.voicePromoted || existing?.voiceMastered,
            lastVoiceUri: localUri,
            lastSpokenEn: res.userMessage.textEn ?? undefined,
            lastSpokenAt: spokenAt,
          };
        }
      }
      return {
        ...old,
        notes,
        chats: { ...old.chats, [friendId]: nextChat },
        firstReviewedAt: res.evaReview && prevChat.isFirstSession
          ? old.firstReviewedAt ?? Date.now()
          : old.firstReviewedAt,
      };
    });

    if (res.updatedUser) {
      setServerUser(res.updatedUser);
      update((old) =>
        old.profile && res.updatedUser
          ? {
              ...old,
              profile: { ...old.profile, circle: res.updatedUser.focusCircle },
            }
          : old,
      );
    } else if (res.personaUpdated) {
      void api.getUserMe().then((me) => setServerUser(me.user)).catch(() => undefined);
    }
    if (res.nextDayFollowup) {
      void syncPushNotifications([res.nextDayFollowup], friendsByIdRef.current, true, false).catch(() => undefined);
    }
    if (res.hits.length > 0) {
      void refreshChunks();
    }
    if (res.evaReview) {
      void refreshHome();
      void api.getUserMe().then((me) => {
        setServerUser(me.user);
        setServerStats(me.stats);
      }).catch(() => undefined);
    }
  }, [refreshChunks, refreshHome, update]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [storedUser, storedToken] = await Promise.all([
          AsyncStorage.getItem(AUTH_STORE),
          AsyncStorage.getItem(AUTH_TOKEN_STORE),
        ]);
        if (active && storedUser?.trim()) {
          const cleanId = storedUser.trim();
          setAuthUserId(cleanId);
          setAuthUserState(cleanId);
        }
        if (active && storedToken?.trim()) {
          setAuthToken(storedToken.trim());
        }
        const savedRaw = await AsyncStorage.getItem(STORE);
        if (active && savedRaw) {
          const parsed = { ...freshProgress(), ...JSON.parse(savedRaw) } as Progress;
          const normalizedTimes = normalizeReminderTimes(parsed.reminderTimes, parsed.reminder);
          const saved: Progress = {
            ...parsed,
            reminderTimes: normalizedTimes,
            reminder: normalizedTimes[0],
          };
          state.current = saved;
          setProgress(saved);
        }
        const catalogRaw = await AsyncStorage.getItem(CATALOG_STORE);
        if (active && catalogRaw) {
          const catalog = JSON.parse(catalogRaw) as {
            people?: ApiFriend[];
            recommendedIds?: string[];
            starters?: ApiCircleStarter[];
            starterChunks?: ApiChunk[];
          };
          if (Array.isArray(catalog.people) && catalog.people.length > 0) {
            setPeople(catalog.people);
            friendsByIdRef.current = Object.fromEntries(catalog.people.map((f) => [f.id, f]));
          }
          if (Array.isArray(catalog.recommendedIds)) {
            setRecommendedFriendIds(catalog.recommendedIds);
          }
          if (Array.isArray(catalog.starters) && catalog.starters.length > 0) {
            const cachedStarterMap: Partial<Record<ApiCircle, ApiCircleStarter>> = {};
            for (const s of catalog.starters) cachedStarterMap[s.circle] = s;
            setStartersByCircle(cachedStarterMap);
          }
          const cachedChunks: ApiChunk[] = [
            ...(catalog.starters?.map((s) => s.chunk) ?? []),
            ...(catalog.starterChunks ?? []),
          ];
          if (cachedChunks.length > 0) registerChunks(cachedChunks);
        }
      } catch {
        // ignore storage read error
      }
      try {
        await refreshAll();
      } catch {
        if (active) {
          setBackendOnline(false);
          setToast('暂时连不上服务器，请检查网络后重试');
        }
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => { active = false; };
  }, [refreshAll]);

  useEffect(() => {
    if (!loaded) return;
    const refresh = () => {
      setNow(Date.now());
    };
    const subscription = AppState.addEventListener('change', (mode) => {
      if (mode === 'active') {
        refresh();
        if (state.current.profile) {
          void Promise.all([refreshDailyWords(), refreshSentences(), refreshReadings(), refreshHome()]);
          void triggerProactivePulse({ trigger: 'APP_OPEN' });
        }
      } else if (!media.isBackgroundPlayback()) {
        media.stop();
      }
    });
    const tick = setInterval(refresh, 5000);
    return () => { subscription.remove(); clearInterval(tick); };
  }, [loaded, media.stop, media.isBackgroundPlayback, refreshHome, refreshDailyWords, refreshSentences, refreshReadings, triggerProactivePulse]);

  useEffect(() => {
    if (!loaded || !backendOnline || !progress.profile) return;
    update(old => {
      const seenLearning = { ...old.seenLearning };
      let initialized = false;
      for (const page of Object.keys(learningItems) as LearningPage[]) {
        if (seenLearning[page] !== undefined) continue;
        seenLearning[page] = learningItems[page];
        initialized = true;
      }
      return initialized ? { ...old, seenLearning } : old;
    });
  }, [loaded, backendOnline, progress.profile, learningItems, update]);

  useEffect(() => {
    if (!loaded || !nativeNotifications) return;
    let launchTimer: ReturnType<typeof setTimeout> | undefined;
    const show = (response: Notifications.NotificationResponse) => {
      const friendId = response.notification.request.content.data?.friendId;
      if (typeof friendId !== 'string' || !friendsByIdRef.current[friendId]) return;
      const navigate = () => {
        if (navigationRef.isReady() && state.current.profile) {
          void api.deliverProactive().then(() => refreshHome()).catch(() => undefined);
          navigationRef.navigate('Chat', { id: friendId });
          void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
        }
      };
      if (navigationRef.isReady()) navigate();
      else launchTimer = setTimeout(navigate, 400);
    };
    const subscription = Notifications.addNotificationResponseReceivedListener(show);
    const last = Notifications.getLastNotificationResponse();
    if (last) show(last);
    return () => { subscription.remove(); if (launchTimer) clearTimeout(launchTimer); };
  }, [loaded, refreshHome]);

  const dark = progress.theme === 'dark' || (progress.theme === 'system' && system === 'dark');

  return (
    <Context.Provider
      value={{
        progress,
        update,
        theme: dark ? darkTheme : lightTheme,
        dark,
        isFullListUnlocked,
        now,
        loaded,
        backendOnline,
        toast,
        announce,
        incomingBanner,
        dismissBanner,
        markMomentum,
        consumeMomentum,
        triggerProactivePulse,
        media,
        authUserId,
        switchAccount,
        serverUser,
        serverStats,
        friends,
        people,
        friendsById,
        recommendedFriendIds,
        defaultFriendId,
        evaPinnedPreview,
        startersByCircle,
        chunksByForm,
        dailyWords,
        dailyWordsMeta,
        starterSuggestions,
        tracks,
        readings,
        readingsMeta,
        learningItems,
        refreshAll,
        refreshHome,
        refreshDailyWords,
        refreshSentences,
        refreshReadings,
        loadMoreReadings,
        refreshChunks,
        syncChatFromServer,
        collectPhrase,
        removeNotePhrase,
        attachMessageEnrichment,
        registerChunks,
        updateUserPrefs,
        applyOnboardingResult,
        resetOnboardingState,
        applySendMessageResult,
      }}
    >
      {children}
    </Context.Provider>
  );
}

export function ForceTheme({ mode, children }: { mode: 'dark' | 'light'; children: ReactNode }) {
  return <ThemeOverrideContext.Provider value={mode}>{children}</ThemeOverrideContext.Provider>;
}

export function useSession() {
  const state = useContext(Context);
  if (!state) throw new Error('Missing session provider');
  const forced = useContext(ThemeOverrideContext);
  return useMemo(() => {
    if (!forced) return state;
    const dark = forced === 'dark';
    if (state.dark === dark) return state;
    return { ...state, dark, theme: dark ? darkTheme : lightTheme };
  }, [state, forced]);
}

export function useAcknowledgeLearning(page: LearningPage) {
  const { learningItems, update } = useSession();
  const items = learningItems[page];
  useFocusEffect(useCallback(() => {
    update(old => {
      const seen = old.seenLearning[page];
      if (!hasNewLearningItems(items, seen)) return old;
      return { ...old, seenLearning: { ...old.seenLearning, [page]: items } };
    });
  }, [items, page, update]));
}
