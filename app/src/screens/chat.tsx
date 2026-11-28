import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { getRecordingPermissionsAsync, useAudioPlayerStatus } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Animated, Easing, Keyboard, KeyboardAvoidingView, PanResponder, Platform, ScrollView, Text, TextInput, View, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, type ApiCantSayOption, type ApiLinkingTip, type ApiSceneBrief, type ApiTranslateIntentResponse } from '../api';
import { useHoldRecorder } from '../media';
import type { Routes } from '../navigation';
import { chineseDominant, type InputMode, type Message } from '../progress';
import { useSession } from '../session';
import { formatChatDividerTime, formatClockSeconds, formatFriendCityTime } from '../time';
import { Avatar, Button, ChunkSheet, ChunkText, Dot, grow, Header, Icon, IconButton, Label, Panel, Pill, playChunk, row, spread, Tag, Tap, useAudioOnScreen, Wave } from '../ui';

const tiers = ['简单保底', '含目标词块', '地道进阶'];
const METER_FACTORS = [0.42, 0.72, 0.96, 0.62, 1.0, 0.78, 0.92, 0.66, 0.45];

type EvaReviewCardData = {
  header: string;
  youSaid: string;
  nativeSays: string;
  comment?: string;
  recommendedPhrase?: string;
};

function parseEvaReviewCard(text: string): EvaReviewCardData | null {
  const match = text.match(
    /^【(.+?)】\s*\n你刚才说：["“](.+?)["”]\s*\n老外通常说：["“](.+?)["”](?:\s*[（(]([^）)\n]+)[）)])?(?:\s*\n推荐词块：(.+?))?\s*$/s,
  );
  if (!match) return null;
  return {
    header: match[1].trim(),
    youSaid: match[2].trim(),
    nativeSays: match[3].trim(),
    comment: match[4]?.trim(),
    recommendedPhrase: match[5]?.trim(),
  };
}

function shouldShowTimeDivider(prev?: Message, curr?: Message): boolean {
  if (!curr?.createdAt) return false;
  if (!prev?.createdAt) return true;
  const prevDate = new Date(prev.createdAt);
  const currDate = new Date(curr.createdAt);
  if (prevDate.toDateString() !== currDate.toDateString()) return true;
  return currDate.getTime() - prevDate.getTime() > 5 * 60 * 1000;
}

type Teleprompter = { fullEn: string; zh: string };

export function Chat({ navigation, route }: NativeStackScreenProps<Routes, 'Chat'>) {
  const { id, entry = '对话' } = route.params;
  const {
    theme, dark, progress, media, announce, now, friendsById, chunksByForm,
    serverUser, syncChatFromServer, collectPhrase, applySendMessageResult, attachMessageEnrichment, markMomentum,
  } = useSession();

  const person = friendsById[id];
  const chat = progress.chats[id];
  const messages = chat?.messages ?? [];
  const isEva = person?.kind === 'TEACHER';
  const [mode, setMode] = useState<InputMode>(isEva ? 'text' : 'voice');
  const [input, setInput] = useState('');
  const [drawer, setDrawer] = useState(false);
  const [nudge, setNudge] = useState(false);
  const [blockedZh, setBlockedZh] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [expandedUpgrades, setExpandedUpgrades] = useState<Record<string, boolean>>({});
  const [linkingTips, setLinkingTips] = useState<Record<string, ApiLinkingTip>>({});
  const [chunk, setChunk] = useState<string | null>(null);
  const [hintData, setHintData] = useState<{ recommendedLevel: 1 | 2 | 3; options: ApiCantSayOption[] } | null>(null);
  const [hintsLoading, setHintsLoading] = useState(false);
  const [teleprompter, setTeleprompter] = useState<Teleprompter | null>(null);
  const [showIntentBox, setShowIntentBox] = useState(false);
  const [intentInput, setIntentInput] = useState('');
  const [intentLoading, setIntentLoading] = useState(false);
  const [intentResult, setIntentResult] = useState<ApiTranslateIntentResponse | null>(null);
  const [pendingUserMsg, setPendingUserMsg] = useState<{
    id: string;
    text: string;
    kind: InputMode;
    seconds?: number;
  } | null>(null);
  const [failedTurn, setFailedTurn] = useState<{
    id: string;
    text: string;
    kind: InputMode;
    uri?: string;
    seconds?: number;
    audioBase64?: string | null;
    usedCantSay: boolean;
    cantSayLevel?: number;
    scaffoldAssisted: boolean;
  } | null>(null);
  const [evaReadyBanner, setEvaReadyBanner] = useState(false);
  const [cancelGesture, setCancelGesture] = useState(false);
  const [heldReply, setHeldReply] = useState<ApiCantSayOption | null>(null);
  const [waitingReply, setWaitingReply] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [briefCollapsed, setBriefCollapsed] = useState(false);
  const [briefHeight, setBriefHeight] = useState(0);
  const insets = useSafeAreaInsets();
  const typingPulse = useRef(new Animated.Value(0.35)).current;
  const ignoreNextResizeRef = useRef(false);

  const focusInput = useRef(false);
  const asked = useRef(false);
  const listened = useRef(false);
  const voiceReadFromPrompt = useRef(false);
  const selectedCantSayLevel = useRef<number | null>(null);
  const teleprompterRef = useRef<Teleprompter | null>(null);
  const sending = useRef(false);
  const active = useRef(false);
  const sentThisVisitRef = useRef(false);
  const autoOpenedHintRef = useRef<string | null>(null);
  const pollTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const cancelGestureRef = useRef(false);
  const replyHoldRef = useRef(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const status = useAudioPlayerStatus(media.player);

  const clearPollTimers = useCallback(() => {
    for (const timer of pollTimersRef.current) clearTimeout(timer);
    pollTimersRef.current = [];
  }, []);

  const updateTeleprompter = useCallback((next: Teleprompter | null) => {
    teleprompterRef.current = next;
    setTeleprompter(next);
  }, []);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = Keyboard.addListener(showEvent, () => {
      setKeyboardVisible(true);
      setBriefCollapsed(prev => {
        if (!prev) ignoreNextResizeRef.current = true;
        return true;
      });
    });
    const onHide = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, []);

  useEffect(() => {
    if (!waitingReply) {
      typingPulse.setValue(0.35);
      return;
    }
    const anim = Animated.loop(Animated.sequence([
      Animated.timing(typingPulse, { toValue: 1, duration: 520, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(typingPulse, { toValue: 0.35, duration: 520, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    anim.start();
    return () => anim.stop();
  }, [waitingReply, typingPulse]);

  const isFirst = (chat?.isFirstSession ?? progress.firstChatId === id) && !progress.firstReviewedAt;
  const chunkNames = useMemo(() => Object.keys(chunksByForm), [chunksByForm]);
  const effectiveSpeechRate = chat?.speechRate ?? (progress.profile?.level === 'zero' ? 0.88 : 1);

  const back = () => navigation.goBack();
  useAudioOnScreen();

  useEffect(() => {
    if (isEva || chat?.rounds || progress.profile?.level !== 'zero') return;
    if (autoOpenedHintRef.current === id) return;
    autoOpenedHintRef.current = id;
    setDrawer(true);
    if (chat?.conversationId) {
      void api.getCantSayHints(chat.conversationId).then(res => {
        if (active.current) {
          setHintData(res);
        }
      }).catch(() => undefined);
    }
  }, [id, isEva, isFirst, chat?.rounds, chat?.conversationId, progress.profile?.level]);

  useFocusEffect(useCallback(() => {
    active.current = true;
    sentThisVisitRef.current = false;
    setHintData(null);
    setHintsLoading(false);
    setEvaReadyBanner(false);
    setFailedTurn(null);
    replyHoldRef.current = false;
    setHeldReply(null);
    updateTeleprompter(null);
    setIntentResult(null);
    setShowIntentBox(false);
    setBlockedZh('');
    setBriefCollapsed(false);
    void syncChatFromServer(id);
    void getRecordingPermissionsAsync().then(permission => {
      if (active.current && !permission.granted && !permission.canAskAgain) setMode('text');
    }).catch(() => undefined);
    return () => {
      active.current = false;
      clearPollTimers();
      if (!isEva && sentThisVisitRef.current) {
        markMomentum({ trigger: 'CHAT_MOMENTUM', excludeFriendId: id, referrerFriendId: id });
      }
    };
  }, [clearPollTimers, id, isEva, markMomentum, syncChatFromServer, updateTeleprompter]));

  function playMessage(message: Message, temporaryRate?: number) {
    const rate = temporaryRate ?? message.rate ?? 1;
    const toggle = temporaryRate === undefined;
    media.playSpeech(message.id, {
      text: message.en,
      audioUrl: message.audioUrl,
      localUri: message.uri,
      person: message.sender === 'other' ? person : undefined,
      rate,
      toggle,
    });
  }

  function playSentence(key: string, text: string, rate = 0.92) {
    const clean = text.trim();
    if (!clean) return;
    media.playSpeech(key, {
      text: clean,
      person,
      rate,
      toggle: true,
    });
  }

  function scheduleEnrichmentPoll(conversationId: string, messageId: string, expectEva: boolean) {
    clearPollTimers();
    const delays = [1800, 4000, 7000, 11000, 16000, 22000];
    let settled = false;
    delays.forEach((delay, idx) => {
      const timer = setTimeout(() => {
        if (!active.current || settled) return;
        void api.getPostTurnEnrichment(conversationId, messageId).then((res) => {
          if (!active.current || settled) return;
          if (res.status === 'ready' || idx === delays.length - 1) {
            if (res.status === 'ready') {
              settled = true;
              clearPollTimers();
            }
            const hasEva = Boolean(res.evaReview);
            if (res.inlineUpgrade || hasEva || res.nextDayFollowup || res.personaUpdated || res.updatedUser) {
              attachMessageEnrichment(id, messageId, {
                inlineUpgrade: res.inlineUpgrade,
                evaReview: hasEva,
                nextDayFollowup: res.nextDayFollowup,
                personaUpdated: res.personaUpdated,
                updatedUser: res.updatedUser,
              });
            }
            if (res.personaUpdated) {
              announce('口语资料卡已根据聊天自动更新');
            }
            if (hasEva || (expectEva && res.status === 'ready')) {
              setEvaReadyBanner(true);
            }
          }
        }).catch(() => undefined);
      }, delay);
      pollTimersRef.current.push(timer);
    });
  }

  async function submit(
    text: string,
    inputMode: InputMode,
    uri?: string,
    seconds?: number,
    audioBase64?: string | null,
    retryOverride?: { usedCantSay: boolean; cantSayLevel?: number; scaffoldAssisted: boolean },
  ) {
    if (!active.current || !person || sending.current) return;
    const clean = text.trim();
    if (!clean && !(inputMode === 'voice' && audioBase64)) {
      if (inputMode === 'voice') announce('没识别到语音，可以再说一次或用键盘回复');
      return;
    }
    if (!isEva && clean && chineseDominant(clean)) {
      setBlockedZh(clean);
      setNudge(true);
      return;
    }
    setNudge(false);
    setBlockedZh('');
    setDrawer(false);
    setFailedTurn(null);
    sending.current = true;
    setPendingUserMsg({
      id: 'pending-' + Date.now(),
      text: clean || '语音识别中…',
      kind: inputMode,
      seconds,
    });
    setWaitingReply(true);

    const usedCantSay = retryOverride ? retryOverride.usedCantSay : (asked.current || selectedCantSayLevel.current !== null);
    const cantSayLevel = retryOverride ? retryOverride.cantSayLevel : (selectedCantSayLevel.current ?? undefined);
    const scaffoldAssisted = retryOverride?.scaffoldAssisted
      ?? (inputMode === 'voice' && voiceReadFromPrompt.current);

    try {
      let conversationId = chat?.conversationId;
      if (!conversationId) {
        const synced = await syncChatFromServer(id);
        conversationId = synced?.conversationId;
      }
      if (!conversationId) {
        setFailedTurn({
          id: 'failed-' + Date.now(),
          text: clean,
          kind: inputMode,
          uri,
          seconds,
          audioBase64,
          usedCantSay,
          cantSayLevel,
          scaffoldAssisted,
        });
        announce('网络有点不稳定，点一下重发');
        return;
      }

      const res = await api.sendChatMessage(conversationId, {
        inputMode: inputMode === 'voice' ? 'VOICE' : 'TEXT',
        ...(clean ? { text: clean } : {}),
        ...(audioBase64 && !clean ? { audioBase64, audioFormat: 'm4a' as const } : {}),
        ...(seconds ? { durationSec: seconds } : {}),
        usedCantSay,
        ...(cantSayLevel ? { cantSayLevel } : {}),
        scaffoldAssisted,
        awaitEva: false,
      });

      if (res.blockedChinese) {
        setBlockedZh(clean);
        setNudge(true);
        return;
      }

      if (inputMode === 'text') setInput(current => current.trim() === clean ? '' : current);
      selectedCantSayLevel.current = null;
      asked.current = false;
      listened.current = false;
      setHintData(null);
      updateTeleprompter(null);
      setIntentResult(null);
      setShowIntentBox(false);
      sentThisVisitRef.current = true;

      setPendingUserMsg(null);
      setWaitingReply(false);
      applySendMessageResult(id, conversationId, res, uri);

      if (isEva && res.personaUpdated) {
        announce('Eva 已更新你的口语资料卡');
      } else if (res.hits.length > 0) {
        const promoted = res.hits.some(h => h.voicePromoted);
        announce(promoted ? '语音掌握 +1 · 48h 后换好友复考' : '已热身 · 下次试试脱稿说出来');
      } else if (res.evaReview) {
        setEvaReadyBanner(true);
      }

      if (res.enrichmentPending || res.evaReviewPending) {
        scheduleEnrichmentPoll(conversationId, res.userMessage.id, Boolean(res.evaReviewPending));
      }

      if (res.friendMessage?.textEn) {
        media.playSpeech(res.friendMessage.id, {
          text: res.friendMessage.textEn,
          audioUrl: res.friendMessage.audioUrl,
          person,
          rate: res.friendMessage.speechRate ?? 1,
          toggle: false,
        });
      }
    } catch {
      setFailedTurn({
        id: 'failed-' + Date.now(),
        text: clean,
        kind: inputMode,
        uri,
        seconds,
        audioBase64,
        usedCantSay,
        cantSayLevel,
        scaffoldAssisted,
      });
      announce('网络有点不稳定，点一下重发');
    } finally {
      setPendingUserMsg(null);
      setWaitingReply(false);
      sending.current = false;
    }
  }

  const recorder = useHoldRecorder(data => {
    void submit(data.transcript ?? '', 'voice', data.uri, data.seconds, data.audioBase64);
  }, reason => {
    if (reason === 'denied') {
      setMode('text');
      announce('麦克风未授权，已切换到键盘');
    } else announce(reason === 'short' ? '按住说完，再松手发送' : '录音暂不可用，可以用键盘回复');
  }, media.stop);

  const recorderBeginRef = useRef(recorder.begin);
  const recorderEndRef = useRef(recorder.end);
  const recorderCancelRef = useRef(recorder.cancel);
  const announceRef = useRef(announce);
  recorderBeginRef.current = recorder.begin;
  recorderEndRef.current = recorder.end;
  recorderCancelRef.current = recorder.cancel;
  announceRef.current = announce;

  const [holdPanResponder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        cancelGestureRef.current = false;
        setCancelGesture(false);
        voiceReadFromPrompt.current = Boolean(teleprompterRef.current);
        if (!replyHoldRef.current) setDrawer(false);
        void recorderBeginRef.current();
      },
      onPanResponderMove: (_evt, gs) => {
        const shouldCancel = gs.dy < -55;
        if (shouldCancel !== cancelGestureRef.current) {
          cancelGestureRef.current = shouldCancel;
          setCancelGesture(shouldCancel);
          if (Platform.OS !== 'web') {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
          }
        }
      },
      onPanResponderRelease: () => {
        const shouldCancel = cancelGestureRef.current;
        replyHoldRef.current = false;
        setHeldReply(null);
        cancelGestureRef.current = false;
        setCancelGesture(false);
        if (shouldCancel) {
          void recorderCancelRef.current();
          announceRef.current('已取消发送');
        } else {
          void recorderEndRef.current();
        }
      },
      onPanResponderTerminate: () => {
        replyHoldRef.current = false;
        setHeldReply(null);
        cancelGestureRef.current = false;
        setCancelGesture(false);
        void recorderCancelRef.current();
      },
    }),
  );

  if (!person) return <Header onBack={back} back={entry} backIconOnly />;

  function openPhrase(phrase: string) {
    collectPhrase(phrase, 'CHAT', '对话听读 · ' + person.name);
    setChunk(phrase);
    const meta = chunksByForm[phrase.toLowerCase()];
    playChunk(media, phrase, 0.9, meta?.audioUrl);
  }

  function openHints() {
    setNudge(false);
    const opening = !drawer;
    if (opening) {
      asked.current = true;
      Keyboard.dismiss();
      setBriefCollapsed(prev => {
        if (!prev) ignoreNextResizeRef.current = true;
        return true;
      });
      if (chat?.conversationId) {
        setHintsLoading(true);
        void api.getCantSayHints(chat.conversationId).then(res => {
          if (active.current) {
            setHintData(res);
          }
        }).catch(() => undefined).finally(() => {
          if (active.current) setHintsLoading(false);
        });
      }
    }
    setDrawer(opening);
  }

  async function requestIntentTranslate(rawText?: string) {
    const query = (rawText ?? intentInput).trim();
    if (!query || intentLoading) return;
    setIntentLoading(true);
    try {
      let conversationId = chat?.conversationId;
      if (!conversationId) {
        const synced = await syncChatFromServer(id);
        conversationId = synced?.conversationId;
      }
      if (!conversationId) {
        announce('会话连接失败，请确认后端服务已启动');
        return;
      }
      const res = await api.translateIntent(conversationId, query);
      if (active.current) {
        setIntentResult(res);
      }
    } catch {
      announce('嘴替生成失败，请稍后重试');
    } finally {
      if (active.current) setIntentLoading(false);
    }
  }

  function openIntentTranslator(prefill?: string) {
    const seed = (prefill ?? '').trim();
    setNudge(false);
    setDrawer(true);
    setShowIntentBox(true);
    asked.current = true;
    if (seed) {
      setInput('');
      setIntentInput(seed);
      void requestIntentTranslate(seed);
    }
  }

  function activateTeleprompter(params: Teleprompter & {
    level?: number;
    closeDrawer?: boolean;
    playKey?: string;
  }) {
    setMode('voice');
    updateTeleprompter({ fullEn: params.fullEn, zh: params.zh });
    selectedCantSayLevel.current = params.level ?? null;

    if (params.closeDrawer) setDrawer(false);
    if (params.playKey) playSentence(params.playKey, params.fullEn, 0.92);
  }

  const fallbackTier = progress.profile?.level === 'zero' ? 1 : progress.profile?.level === 'stiff' ? 3 : 2;
  const suggestedTier = hintData?.recommendedLevel ?? fallbackTier;
  const fallbackOptions: ApiCantSayOption[] = (person.starterOptions ?? []).map((opt, idx) => ({
    level: opt.level,
    label: tiers[idx] ?? tiers[1],
    stanceZh: opt.stanceZh,
    en: opt.en,
    zh: opt.zh,
    chunkId: opt.chunkId ?? null,
    targetPhrase: opt.chunk ?? null,
    highlightPhrase: opt.level === 2 && opt.chunk && !progress.notes[opt.chunk.toLowerCase()]?.assisted ? opt.chunk : null,
  }));
  const hintOptions = hintData?.options ?? fallbackOptions;
  const archived = chat?.archived;
  const cityTime = !isEva ? formatFriendCityTime(person.city, now) : null;
  const visibleMessages = useMemo(() => messages.filter((m) => m.kind !== 'scene_brief'), [messages]);
  const activeBrief: ApiSceneBrief | null = useMemo(() => {
    if (isEva) return null;
    const stored = chat?.sceneBrief ?? null;
    const base = person.defaultSceneBrief ?? null;
    if (!stored) return base;
    if (!base) return stored;
    const isLegacyUnstructured = !stored.topicFocus && !stored.talkAngles?.length;
    const isCustomTag =
      stored.tag === '续接上次话题' ||
      stored.tag === '情景续接' ||
      stored.tag.includes('实战') ||
      stored.tag.includes('读后');
    const shouldUpgradeBg = isLegacyUnstructured && !isCustomTag && base.background.length > stored.background.length;
    return {
      ...stored,
      userRole: stored.userRole ?? base.userRole,
      background: shouldUpgradeBg ? base.background : stored.background,
      topicFocus: stored.topicFocus ?? base.topicFocus,
      goal: stored.goal ?? base.goal,
      talkAngles: stored.talkAngles?.length ? stored.talkAngles : base.talkAngles,
      suggestedPhrase: stored.suggestedPhrase ?? base.suggestedPhrase,
    };
  }, [isEva, chat?.sceneBrief, person.defaultSceneBrief]);

  function toggleBriefCollapsed() {
    ignoreNextResizeRef.current = true;
    setBriefCollapsed(prev => !prev);
  }

  function renderFloatingSceneBrief(brief: ApiSceneBrief) {
    const cardBg = dark ? 'rgba(28, 28, 32, 0.96)' : 'rgba(255, 255, 255, 0.96)';
    const cardShadow = {
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: dark ? 0.36 : 0.09,
      shadowRadius: 14,
      elevation: 6,
    };
    const briefToggle = (
      <View style={[row, {
        gap: 4,
        flexShrink: 0,
        minHeight: 26,
        paddingHorizontal: 8,
        borderRadius: 8,
        backgroundColor: theme.accent,
      }]}>
        <Label size={11} weight="700" style={{ color: theme.accentText }}>{briefCollapsed ? '展开' : '收起'}</Label>
        <Icon name={briefCollapsed ? 'down' : 'up'} size={14} color={theme.accentText} />
      </View>
    );

    if (briefCollapsed) {
      return (
        <Tap
          onPress={toggleBriefCollapsed}
          label="展开聊天背景卡"
          expanded={false}
          style={{
            ...spread,
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 9,
            borderRadius: 14,
            backgroundColor: cardBg,
            borderWidth: 1,
            borderColor: theme.borderStrong,
            ...cardShadow,
          }}>
          <View style={[row, grow, { gap: 7 }]}>
            <Dot size={6} />
            <Label size={11.5} weight="700" style={{ flexShrink: 0 }}>{brief.tag}</Label>
            <Label size={11.5} tone="dim" lines={1} style={grow}>
              {brief.topicFocus ?? brief.background}
            </Label>
          </View>
          {briefToggle}
        </Tap>
      );
    }

    return (
      <View style={{
        borderRadius: 16,
        backgroundColor: cardBg,
        borderWidth: 1,
        borderColor: theme.borderStrong,
        paddingHorizontal: 12,
        paddingVertical: 10,
        gap: 7,
        ...cardShadow,
      }}>
        <Tap onPress={toggleBriefCollapsed} label="收起聊天背景卡" expanded style={[spread, { gap: 8 }]}>
          <View style={[row, grow, { gap: 6 }]}>
            <Dot size={6} />
            <Label size={12} weight="700" lines={1} style={grow}>{brief.tag}</Label>
          </View>
          {briefToggle}
        </Tap>
        <View style={{ height: 1, backgroundColor: theme.border }} />
        <ScrollView style={{ maxHeight: 220 }} bounces={false} showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {!!brief.userRole && (
            <Label size={12} tone="dim" style={{ lineHeight: 17 }}>
              <Text style={{ color: theme.text3, fontWeight: '700' }}>你的身份：</Text>
              {brief.userRole}
            </Label>
          )}
          <Label size={12} tone="dim" style={{ lineHeight: 17.5 }}>
            <Text style={{ color: theme.text3, fontWeight: '700' }}>
              {brief.mode === 'SCENARIO' ? '当前前情：' : '聊天背景：'}
            </Text>
            {brief.background}
          </Label>
          {!!brief.topicFocus && (
            <Label size={12.5} style={{ lineHeight: 18 }}>
              <Text style={{ color: theme.text, fontWeight: '700' }}>当前话题：</Text>
              {brief.topicFocus}
            </Label>
          )}
          {!!brief.goal && (
            <Label size={12.5} weight="600" style={{ lineHeight: 18 }}>
              <Text style={{ color: theme.accentForeground, fontWeight: '700' }}>本局目标：</Text>
              {brief.goal}
            </Label>
          )}
          {!!brief.talkAngles?.length && (
            <View style={{ gap: 5, paddingTop: 2 }}>
              <View style={[spread, { gap: 6 }]}>
                <Label size={11} weight="600" tone="muted">
                  {brief.mode === 'SCENARIO' ? '回应思路' : '可以聊这些'}
                </Label>
                <Label size={10.5} tone="muted">点一下查英文怎么说</Label>
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {brief.talkAngles.map((angle, idx) => (
                  <Tap
                    key={idx}
                    label={`用中文嘴替查：${angle}`}
                    onPress={() => {
                      ignoreNextResizeRef.current = true;
                      setBriefCollapsed(true);
                      openIntentTranslator(angle);
                    }}
                    style={{
                      backgroundColor: theme.surface,
                      borderWidth: 1,
                      borderColor: theme.borderStrong,
                      borderRadius: 9,
                      paddingHorizontal: 9,
                      paddingVertical: 5,
                    }}>
                    <Label size={11.5} weight="500">{angle}</Label>
                  </Tap>
                ))}
              </View>
            </View>
          )}
          {!!brief.suggestedPhrase && (
            <View style={{
              ...row,
              gap: 6,
              backgroundColor: theme.accentTint,
              borderRadius: 9,
              paddingHorizontal: 9,
              paddingVertical: 5,
            }}>
              <Dot size={5} />
              <Label size={11.5} weight="600" style={grow}>{brief.suggestedPhrase}</Label>
            </View>
          )}
        </ScrollView>
      </View>
    );
  }

  return <KeyboardAvoidingView keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top : 0} behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: theme.bg }}>
    <Header onBack={back} back={entry} backIconOnly titleNode={<View style={[row, { gap: 8, maxWidth: '64%' }]}>
      <Avatar avatarId={person.id} initial={person.initial} eva={isEva} size={34} />
      <View style={{ flexShrink: 1 }}>
        <View style={[row, { gap: 6 }]}>
          <Label size={15} weight="700" lines={1}>{person.name}</Label>
          {!isEva && effectiveSpeechRate < 1 && <Tag text={`${effectiveSpeechRate}x`} />}
        </View>
        <Label size={11} tone="muted" lines={1}>{person.roleLabel}{cityTime ? ` · ${cityTime}` : ''}</Label>
      </View>
    </View>} />
    <View style={{ flex: 1, position: 'relative' }}>
      <ScrollView
        ref={scroll}
        style={{ flex: 1 }}
        contentContainerStyle={{
          padding: 14,
          paddingTop: activeBrief ? Math.max(briefHeight + 18, 60) : 16,
          paddingBottom: 20,
          gap: 16,
        }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onContentSizeChange={() => {
          if (ignoreNextResizeRef.current) {
            ignoreNextResizeRef.current = false;
            return;
          }
          scroll.current?.scrollToEnd({ animated: visibleMessages.length > 1 });
        }}>
        {visibleMessages.map((message, messageIdx) => {
          const prevMessage = messageIdx > 0 ? visibleMessages[messageIdx - 1] : undefined;
          const dividerLabel = shouldShowTimeDivider(prevMessage, message)
            ? formatChatDividerTime(message.createdAt, now)
            : null;
        const self = message.sender === 'self';
        const showSubtitles = expanded[message.id] ?? message.defaultExpanded ?? (progress.profile?.level === 'zero');
        const playing = media.key === message.id && status.playing;
        const sec = message.seconds ?? 0;
        const copy = message.en;
        const evaCard = !self && isEva ? parseEvaReviewCard(copy) : null;
        const evaCardPlaying = evaCard ? media.key === `eva-card-${message.id}` && status.playing : false;
        const isVoiceMastered = message.hitMastery === 'voice';
        const highlights = (message.hits ?? []).flatMap(phrase => {
          const meta = chunksByForm[phrase.toLowerCase()];
          return [phrase, ...(meta?.variants ?? [])];
        });
        const ownCopy = highlights.length
          ? copy.split(new RegExp('(' + highlights.map(phrase => phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi'))
            .map((part, index) => index % 2 === 0 ? part : (
              <Text key={index} style={{
                backgroundColor: isVoiceMastered ? theme.accent : theme.yellowBg,
                color: isVoiceMastered ? theme.accentText : theme.yellowText,
                fontWeight: '600',
              }}>{part}</Text>
            ))
          : copy;
        const tip = linkingTips[message.id] ?? message.linkingTip;
        const upgrade = message.inlineUpgrade;
        const upgradeOpen = Boolean(expandedUpgrades[message.id]);
        const upgradePlaying = media.key === `upgrade-${message.id}` && status.playing;

        return <View key={message.id} style={{ gap: 10 }}>
          {!!dividerLabel && (
            <Label size={11} tone="muted" style={{ textAlign: 'center', marginVertical: 2 }}>{dividerLabel}</Label>
          )}
          <View style={{ ...row, alignItems: 'flex-start', flexDirection: self ? 'row-reverse' : 'row', gap: 9 }}>
          <Avatar avatarId={self ? undefined : person.id} initial={self ? (serverUser?.avatarInitial ?? '我') : person.initial} eva={!self && isEva} size={34} />
          <View style={{ maxWidth: '78%', alignItems: self ? 'flex-end' : 'flex-start', gap: 6, flexShrink: 1 }}>
            <View style={{ paddingVertical: 11, paddingHorizontal: 13, borderRadius: 16, borderTopLeftRadius: self ? 16 : 4,
              borderTopRightRadius: self ? 4 : 16, backgroundColor: self ? theme.bubbleSelf : theme.bubbleOther }}>
              {message.kind === 'voice' ? <>
                <View style={[spread, { minWidth: 164, gap: 10 }]}>
                  <IconButton icon={playing ? 'pause' : 'play'} mode="lime" size={28}
                    label={playing ? '暂停语音' : '播放语音'} onPress={() => playMessage(message)} />
                  <Wave playing={playing} tone="accent" /><Label size={11} style={{ color: self ? theme.bubbleSelfText : theme.text3 }}>{sec}″</Label>
                </View>
                {(self || showSubtitles) && !!copy && <View style={{ borderTopWidth: 1, borderTopColor: self ? '#ffffff30' : theme.borderStrong, marginTop: 9, paddingTop: 8, gap: 5 }}>
                  {self ? <Label size={14} style={{ color: theme.bubbleSelfText, lineHeight: 21 }}>{ownCopy}</Label>
                    : <ChunkText size={14} text={copy} phrases={chunkNames} onChunk={openPhrase} />}
                  {!self && !!message.zh && <Label size={12.5} tone="dim" style={{ lineHeight: 19 }}>{message.zh}</Label>}
                  {!self && tip && (
                    <Tap onPress={() => playMessage(message, 0.85)} label="慢速听连读"
                      style={{ ...row, gap: 6, marginTop: 4, paddingTop: 6, borderTopWidth: 1, borderTopColor: theme.border }}>
                      <Icon name="headphones" size={12} color={theme.text3} />
                      <Label size={11.5} tone="muted" style={grow}>
                        <Text style={{ color: theme.text2, fontWeight: '600' }}>{tip.snippet}</Text>
                        {` → ${tip.soundHint} · ${tip.explainZh}`}
                      </Label>
                      <Tag text="0.85x" />
                    </Tap>
                  )}
                </View>}
              </> : evaCard ? (
                <View style={{ gap: 9, minWidth: 224 }}>
                  <View style={spread}>
                    <Tag text={evaCard.header} />
                    <Label size={10.5} tone="muted">对比点评</Label>
                  </View>
                  <View style={{ padding: 9, borderRadius: 10, backgroundColor: theme.bg, borderWidth: 1, borderColor: theme.border, gap: 3 }}>
                    <Label size={10.5} tone="muted" weight="600">你刚才说</Label>
                    <Label size={13} tone="dim" style={{ lineHeight: 19 }}>{evaCard.youSaid}</Label>
                  </View>
                  <View style={{ padding: 10, borderRadius: 11, backgroundColor: theme.bg, borderWidth: 1.5, borderColor: theme.accent, gap: 5 }}>
                    <Label size={10.5} tone="accent" weight="700">老外通常说</Label>
                    <Label size={14} weight="700" style={{ lineHeight: 20 }}>{evaCard.nativeSays}</Label>
                    {!!evaCard.comment && <Label size={11.5} tone="dim">{evaCard.comment}</Label>}
                    {!!evaCard.recommendedPhrase && (
                      <Label size={11.5} tone="muted">
                        推荐词块：<Text style={{ color: theme.text, fontWeight: '700' }}>{evaCard.recommendedPhrase}</Text>
                      </Label>
                    )}
                    {(() => {
                      const evaCollectTarget = evaCard.recommendedPhrase || evaCard.nativeSays;
                      const evaCollected = progress.notes[evaCollectTarget.toLowerCase()]?.practiceQueueKind === 'WORD';
                      return (
                        <View style={[row, { gap: 8, paddingTop: 4 }]}>
                          <Pill
                            icon={evaCardPlaying ? 'pause' : 'play'}
                            text={evaCardPlaying ? '暂停' : '听地道原声'}
                            active={evaCardPlaying}
                            onPress={() => playSentence(`eva-card-${message.id}`, evaCard.nativeSays, 0.92)}
                          />
                          <Pill
                            text={evaCollected ? '已加入每日单词' : '加入每日单词'}
                            active={evaCollected}
                            onPress={() => {
                              if (!evaCollected) collectPhrase(evaCollectTarget, 'EVA', `Eva 点评 · ${evaCard.header}`);
                            }}
                          />
                        </View>
                      );
                    })()}
                  </View>
                </View>
              ) : <Label size={14.5} style={{ lineHeight: 22, color: self ? theme.bubbleSelfText : theme.text }}>{self ? ownCopy : copy}</Label>}
            </View>
            {self && !!message.hits?.length && (
              <View style={{
                ...row,
                gap: 5,
                paddingHorizontal: 9,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: isVoiceMastered ? theme.accent : theme.surface,
                borderWidth: isVoiceMastered ? 0 : 1,
                borderColor: theme.borderStrong,
              }}>
                {isVoiceMastered && <Icon name="check" size={11} color={theme.accentText} />}
                <Label size={11} weight="600" style={{ color: isVoiceMastered ? theme.accentText : theme.text2 }}>
                  {isVoiceMastered ? '语音掌握 +1 · 48h 后换好友复考' : '已热身 · 下次试试脱稿说出来'}
                </Label>
              </View>
            )}
            {self && upgrade && (
              <View style={{
                borderRadius: 12,
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.surface,
                paddingHorizontal: 10,
                paddingVertical: 7,
                gap: 7,
                maxWidth: '100%',
              }}>
                <Tap onPress={() => setExpandedUpgrades(prev => ({ ...prev, [message.id]: !upgradeOpen }))}
                  style={[spread, { gap: 6 }]}>
                  <View style={[row, { gap: 5, flexShrink: 1 }]}>
                    <Icon name="sparkle" size={12} color={theme.text3} />
                    <Label size={11.5} tone="dim" lines={1} style={{ flexShrink: 1 }}>
                      Eva：这样说更地道 → <Text style={{ color: theme.text, fontWeight: '600' }}>{upgrade.phrase}</Text>
                    </Label>
                  </View>
                  <Icon name={upgradeOpen ? 'up' : 'down'} size={12} color={theme.text3} />
                </Tap>
                {upgradeOpen && (
                  <View style={{ gap: 7, paddingTop: 6, borderTopWidth: 1, borderTopColor: theme.border }}>
                    <View style={[row, { gap: 8 }]}>
                      <IconButton
                        icon={upgradePlaying ? 'pause' : 'play'}
                        active={upgradePlaying}
                        size={26}
                        label="试听地道表达"
                        onPress={() => playSentence(`upgrade-${message.id}`, upgrade.nativeSentence, 0.92)}
                      />
                      <View style={[grow, { gap: 2 }]}>
                        <Label size={12.5} weight="600" style={{ lineHeight: 18 }}>{upgrade.nativeSentence}</Label>
                        <Label size={11} tone="muted" style={{ lineHeight: 16 }}>{upgrade.tipZh}</Label>
                      </View>
                    </View>
                    {(() => {
                      const upgradeSaved = progress.notes[upgrade.phrase.toLowerCase()]?.practiceQueueKind === 'WORD';
                      return (
                        <View style={[row, { justifyContent: 'flex-end' }]}>
                          <Pill
                            text={upgradeSaved ? '已加入每日单词' : '+ 加入每日单词'}
                            active={upgradeSaved}
                            style={{ minHeight: 24, paddingHorizontal: 10 }}
                            onPress={() => {
                              if (!upgradeSaved) collectPhrase(upgrade.phrase, 'EVA', '聊中地道升级 · ' + person.name);
                            }}
                          />
                        </View>
                      );
                    })()}
                  </View>
                )}
              </View>
            )}
            {message.kind === 'voice' && !self && <View style={[row, { gap: 6 }]}>
              <Pill text={showSubtitles ? '收起原文' : '听不懂'} style={{ minHeight: 24, backgroundColor: showSubtitles ? theme.surface : theme.bg }}
                onPress={() => {
                  const nextOpen = !showSubtitles;
                  setExpanded({ ...expanded, [message.id]: nextOpen });
                  if (nextOpen) {
                    listened.current = true;
                    playMessage(message, 0.85);
                    if (chat?.conversationId) {
                      void api.tapMessageHelp(chat.conversationId, message.id).then(res => {
                        if (active.current && res.linkingTip) {
                          const tipRes = res.linkingTip;
                          setLinkingTips(prev => ({ ...prev, [message.id]: tipRes }));
                        }
                      }).catch(() => undefined);
                    }
                  }
                }} />
              <Pill text="0.85x" style={{ minHeight: 24, paddingHorizontal: 8, backgroundColor: theme.bg }}
                onPress={() => playMessage(message, 0.85)} />
            </View>}
          </View>
          </View>
        </View>;
      })}
      {failedTurn && <View style={{ ...row, alignItems: 'flex-start', flexDirection: 'row-reverse', gap: 9 }}>
        <Avatar initial={serverUser?.avatarInitial ?? '我'} size={34} />
        <View style={{ maxWidth: '78%', alignItems: 'flex-end', gap: 6, flexShrink: 1 }}>
          <View style={[row, { gap: 8 }]}>
            <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: theme.danger, alignItems: 'center', justifyContent: 'center' }}>
              <Label size={12} weight="800" style={{ color: '#FFFFFF' }}>!</Label>
            </View>
            <View style={{ paddingVertical: 11, paddingHorizontal: 13, borderRadius: 16, borderTopRightRadius: 4, backgroundColor: theme.bubbleSelf, opacity: 0.78 }}>
              <Label size={14} style={{ color: theme.bubbleSelfText, lineHeight: 20 }}>
                {failedTurn.text || `[语音 ${failedTurn.seconds ?? 2}″]`}
              </Label>
            </View>
          </View>
          <View style={[row, { gap: 6 }]}>
            <Pill text="重发" active style={{ minHeight: 24 }} onPress={() => {
              const turn = failedTurn;
              void submit(turn.text, turn.kind, turn.uri, turn.seconds, turn.audioBase64, {
                usedCantSay: turn.usedCantSay,
                cantSayLevel: turn.cantSayLevel,
                scaffoldAssisted: turn.scaffoldAssisted,
              });
            }} />
            <Pill text="取消" style={{ minHeight: 24 }} onPress={() => setFailedTurn(null)} />
          </View>
        </View>
      </View>}
      {pendingUserMsg && <View style={{ ...row, alignItems: 'flex-start', flexDirection: 'row-reverse', gap: 9 }}>
        <Avatar initial={serverUser?.avatarInitial ?? '我'} size={34} />
        <View style={{ maxWidth: '78%', alignItems: 'flex-end', gap: 6, flexShrink: 1 }}>
          <View style={{ paddingVertical: 11, paddingHorizontal: 13, borderRadius: 16, borderTopRightRadius: 4, backgroundColor: theme.bubbleSelf }}>
            {pendingUserMsg.kind === 'voice' ? <>
              <View style={[spread, { minWidth: 164, gap: 10 }]}>
                <IconButton icon="play" mode="lime" size={28} label="发送中" onPress={() => undefined} />
                <Wave playing={false} tone="accent" /><Label size={11} style={{ color: theme.bubbleSelfText }}>{pendingUserMsg.seconds ?? 2}″</Label>
              </View>
              <View style={{ borderTopWidth: 1, borderTopColor: '#ffffff30', marginTop: 9, paddingTop: 8 }}>
                <Label size={14} style={{ color: theme.bubbleSelfText, lineHeight: 21 }}>{pendingUserMsg.text}</Label>
              </View>
            </> : <Label size={14.5} style={{ lineHeight: 22, color: theme.bubbleSelfText }}>{pendingUserMsg.text}</Label>}
          </View>
        </View>
      </View>}
      {waitingReply && <View style={{ ...row, alignItems: 'center', gap: 9 }}>
        <Avatar avatarId={person.id} initial={person.initial} eva={isEva} size={34} />
        <Animated.View style={{ ...row, gap: 8, paddingVertical: 10, paddingHorizontal: 13, borderRadius: 16, borderTopLeftRadius: 4,
          backgroundColor: theme.bubbleOther, opacity: typingPulse }}>
          <Dot size={7} />
          <Label size={13} tone="dim">{isEva ? 'Eva 正在输入…' : `${person.name} 正在发语音…`}</Label>
        </Animated.View>
      </View>}
      </ScrollView>
      {activeBrief && (
        <View
          pointerEvents="box-none"
          onLayout={(e) => {
            const h = Math.round(e.nativeEvent.layout.height);
            setBriefHeight(prev => (Math.abs(prev - h) > 1 ? h : prev));
          }}
          style={{ position: 'absolute', top: 8, left: 12, right: 12, zIndex: 20 }}>
          {renderFloatingSceneBrief(activeBrief)}
        </View>
      )}
    </View>
    {archived ? <View style={[spread, { padding: 14, paddingBottom: Math.max(insets.bottom, 14), backgroundColor: theme.surface, gap: 10 }]}>
      <Dot /><Label size={12.5} tone="dim" style={grow}>事已办结 · 临时会话已自动归档</Label><Pill text="返回对话" onPress={back} />
    </View> : <View style={{ padding: 10, paddingHorizontal: 12, paddingBottom: keyboardVisible ? 10 : Math.max(insets.bottom - 10, 12), gap: 8, borderTopWidth: 1, borderTopColor: theme.border, backgroundColor: theme.bg }}>
      {(recorder.recording || heldReply) && (
        <View style={{
          ...spread,
          gap: 12,
          paddingVertical: 11,
          paddingHorizontal: 14,
          borderRadius: 15,
          backgroundColor: cancelGesture ? 'rgba(255, 69, 58, 0.14)' : theme.glassDark,
          borderWidth: 1,
          borderColor: cancelGesture ? '#FF453A' : 'rgba(255,255,255,0.14)',
        }}>
          <View style={[row, { gap: 3, height: 22 }]}>
            {METER_FACTORS.map((factor, idx) => (
              <View
                key={idx}
                style={{
                  width: 3,
                  height: Math.max(5, Math.round(20 * Math.min(1, recorder.metering * factor + 0.18))),
                  borderRadius: 2,
                  backgroundColor: cancelGesture ? '#FF453A' : theme.accent,
                }}
              />
            ))}
          </View>
          <Label size={12.5} weight="600" style={{ color: cancelGesture ? '#FF453A' : theme.glassDarkText }}>
            {cancelGesture ? '松开手指，取消发送' : !recorder.recording
              ? '正在准备录音…'
              : heldReply ? '录音中 · 照读后松开发送' : '松开发送 · 上滑取消'}
          </Label>
          <Label size={12} weight="700" style={{ color: recorder.durationMs >= 50_000 ? '#FF453A' : theme.glassDarkText }}>
            {formatClockSeconds(Math.floor(recorder.durationMs / 1000))}
          </Label>
        </View>
      )}
      {evaReadyBanner && !isEva && (
        <Tap
          onPress={() => {
            setEvaReadyBanner(false);
            navigation.navigate('Chat', { id: 'eva', entry: '返回' });
          }}
          style={{
            ...spread,
            gap: 8,
            paddingVertical: 9,
            paddingHorizontal: 12,
            borderRadius: 12,
            backgroundColor: theme.accentTint,
            borderWidth: 1,
            borderColor: theme.accent,
          }}>
          <View style={[row, grow, { gap: 7 }]}>
            <Avatar initial="E" eva size={22} />
            <Label size={12.5} weight="700" lines={1} style={grow}>
              Eva 发来一条对比点评 · 点此查看
            </Label>
          </View>
          <Icon name="next" size={14} color={theme.text} />
        </Tap>
      )}
      {nudge && <Panel style={[spread, { borderRadius: 12, padding: 8, paddingHorizontal: 11, gap: 8 }]}>
        <Dot /><Label size={12} tone="dim" style={grow}>Eva 提醒：先用英文说这句吧，可以一键转成英文提词</Label>
        <Pill text={blockedZh ? '用中文嘴替' : '看提示'} active onPress={() => openIntentTranslator(blockedZh)} />
      </Panel>}
      {drawer && !isEva && <Panel style={{ borderRadius: 14, padding: 10, gap: 8, maxHeight: 360 }}>
        <View style={spread}>
          <Tap onPress={() => setShowIntentBox(v => !v)} style={[row, { gap: 5 }]}>
            <Icon name="sparkle" size={13} color={showIntentBox ? theme.accent : theme.text2} />
            <Label size={12} weight="600" tone={showIntentBox ? 'accent' : 'dim'}>想用中文怎么回？</Label>
            <Icon name={showIntentBox ? 'up' : 'down'} size={12} color={theme.text3} />
          </Tap>
          <Label size={11.5} tone="muted" onPress={openHints}>收起</Label>
        </View>
        {showIntentBox && (
          <View style={{ gap: 8, paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: theme.border }}>
            <View style={[row, { gap: 6 }]}>
              <TextInput
                value={intentInput}
                onChangeText={setIntentInput}
                placeholder={
                  serverUser?.personaType === 'TRADE_GLOBAL'
                    ? '输入你想说的中文，如：想把交期延后两天…'
                    : '输入你想说的中文，如：周末想找个咖啡馆放松…'
                }
                placeholderTextColor={theme.text3}
                returnKeyType="search"
                onSubmitEditing={() => void requestIntentTranslate()}
                style={{
                  ...grow,
                  minHeight: 34,
                  paddingHorizontal: 10,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: theme.borderStrong,
                  backgroundColor: theme.bg,
                  color: theme.text,
                  fontSize: 12.5,
                }}
              />
              <Pill
                text={intentLoading ? '生成中…' : '生成'}
                active
                disabled={!intentInput.trim() || intentLoading}
                onPress={() => void requestIntentTranslate()}
                style={{ minHeight: 34, paddingHorizontal: 12 }}
              />
            </View>
            {intentResult && (
              <View style={{ gap: 6 }}>
                <Tap onPress={() => openPhrase(intentResult.chunk.en)}
                  style={{ ...row, gap: 8, padding: 7, paddingHorizontal: 9, borderRadius: 10, backgroundColor: theme.accentTint, borderWidth: 1, borderColor: theme.border }}>
                  <IconButton
                    icon={media.key === 'intent-chunk' && status.playing ? 'pause' : 'play'}
                    active={media.key === 'intent-chunk' && status.playing}
                    size={24}
                    label="试听核心词块"
                    onPress={() => playSentence('intent-chunk', intentResult.chunk.en, 0.9)}
                  />
                  <View style={[grow, { gap: 1 }]}>
                    <Label size={12.5} weight="700">{intentResult.chunk.en}</Label>
                    <Label size={11} tone="dim">{intentResult.chunk.zh}</Label>
                  </View>
                  <Tag text="核心词块" />
                </Tap>
                {intentResult.options.map((opt, idx) => {
                  const key = `intent-opt-${idx}`;
                  const optPlaying = media.key === key && status.playing;
                  return (
                    <View key={key} style={{ ...row, gap: 8, padding: 8, paddingHorizontal: 9, borderRadius: 10, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg }}>
                      <IconButton
                        icon={optPlaying ? 'pause' : 'play'}
                        active={optPlaying}
                        size={26}
                        label={`试听${opt.label}`}
                        onPress={() => {
                          activateTeleprompter({
                            fullEn: opt.en,
                            zh: opt.zh,
                            playKey: key,
                          });
                        }}
                      />
                      <Tap style={[grow, { gap: 2 }]} onPress={() => {
                        activateTeleprompter({
                          fullEn: opt.en,
                          zh: opt.zh,
                          closeDrawer: true,
                          playKey: key,
                        });
                      }}>
                        <Label size={10} tone="muted">{opt.label}</Label>
                        <Label size={12.5} weight="500" style={{ lineHeight: 18 }}>{opt.en}</Label>
                        <Label size={11} tone="muted">{opt.zh}</Label>
                      </Tap>
                      <Pill
                        text="浮到提词条"
                        style={{ minHeight: 24, paddingHorizontal: 8 }}
                        onPress={() => {
                          activateTeleprompter({
                            fullEn: opt.en,
                            zh: opt.zh,
                            closeDrawer: true,
                          });
                        }}
                      />
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        )}
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }} showsVerticalScrollIndicator={false} bounces={false}>
          {hintsLoading && !hintData && (chat?.rounds ?? 0) > 0 ? (
            [1, 2, 3].map((rowIdx) => (
              <View key={rowIdx} style={{ padding: 11, borderRadius: 11, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg, gap: 6 }}>
                <View style={{ height: 10, width: '28%', borderRadius: 5, backgroundColor: theme.surface2 }} />
                <View style={{ height: 14, width: '82%', borderRadius: 6, backgroundColor: theme.surface }} />
                <View style={{ height: 11, width: '54%', borderRadius: 5, backgroundColor: theme.surface }} />
              </View>
            ))
          ) : (heldReply && !hintOptions.some(option => option.level === heldReply.level)
            ? [heldReply, ...hintOptions]
            : hintOptions
          ).map((hint, index) => {
            const option = heldReply?.level === hint.level ? heldReply : hint;
            const optKey = `cant-${option.level}`;
            const optPlaying = media.key === optKey && status.playing;
            const isHeld = heldReply?.level === option.level;
            return (
              <View key={option.level} style={{ ...row, gap: 8, padding: 9, paddingHorizontal: 10, borderRadius: 11, borderWidth: 1, borderColor: isHeld ? theme.accent : theme.border, backgroundColor: theme.bg }}>
                <IconButton
                  icon={optPlaying ? 'pause' : 'play'}
                  active={optPlaying}
                  size={28}
                  label="试听示范句"
                  onPress={() => {
                    activateTeleprompter({
                      fullEn: option.en,
                      zh: option.zh,
                      level: option.level,
                      playKey: optKey,
                    });
                  }}
                />
                <Tap
                  style={[grow, { gap: 2 }]}
                  onPress={() => {
                    activateTeleprompter({
                      fullEn: option.en,
                      zh: option.zh,
                      level: option.level,
                      closeDrawer: true,
                      playKey: optKey,
                    });
                  }}
                >
                  <View style={[row, { gap: 6, flexWrap: 'wrap', marginBottom: 1 }]}>
                    {!!option.stanceZh && <Tag text={option.stanceZh} />}
                    <Label tone="muted" size={10}>
                      {option.label || tiers[index]}{option.level === suggestedTier ? ' · 建议' : ''}
                    </Label>
                  </View>
                  <ChunkText text={option.en} size={13} phrases={option.highlightPhrase ? [option.highlightPhrase] : []} />
                  <Label size={11} tone="muted">{option.zh}</Label>
                </Tap>
                <View
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel="回复"
                  accessibilityHint="按住录音，照读后松开发送，上滑取消"
                  accessibilityState={{ disabled: recorder.busy || waitingReply }}
                  {...(recorder.busy || waitingReply ? {} : {
                    ...holdPanResponder.panHandlers,
                    onResponderGrant: (event: GestureResponderEvent) => {
                      if (sending.current || replyHoldRef.current) return;
                      replyHoldRef.current = true;
                      setHeldReply(option);
                      activateTeleprompter({ fullEn: option.en, zh: option.zh, level: option.level });
                      Keyboard.dismiss();
                      const blockNativeResponder = holdPanResponder.panHandlers.onResponderGrant(event);
                      collectPhrase(option.en, 'CHAT', '语音回复 · ' + person.name, option.zh);
                      return blockNativeResponder;
                    },
                  })}
                  style={{
                    minHeight: 44,
                    minWidth: 48,
                    paddingHorizontal: 10,
                    borderRadius: 22,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: isHeld && cancelGesture ? '#FF453A' : theme.accent,
                    opacity: recorder.busy || waitingReply ? 0.55 : 1,
                  }}>
                  <Label size={12} weight="700" style={{ color: theme.accentText }}>回复</Label>
                </View>
              </View>
            );
          })}
        </ScrollView>
      </Panel>}
      {teleprompter && !drawer && mode === 'voice' && (
        <View style={{
          ...row,
          alignItems: 'flex-start',
          gap: 8,
          padding: 9,
          paddingHorizontal: 11,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: theme.borderStrong,
          backgroundColor: theme.surface,
        }}>
          <IconButton
            icon={media.key === 'teleprompter' && status.playing ? 'pause' : 'play'}
            active={media.key === 'teleprompter' && status.playing}
            size={28}
            label="重播提词示范"
            onPress={() => playSentence('teleprompter', teleprompter.fullEn, 0.9)}
          />
          <View style={[grow, { gap: 2 }]}>
            <Label size={10.5} tone="muted" weight="600">语音提词 · 边看边按住说</Label>
            <Label size={13} weight="500" style={{ lineHeight: 19 }}>{teleprompter.fullEn}</Label>
            <Label size={11} tone="muted">{teleprompter.zh}</Label>
          </View>
          <Tap label="关闭提词条" onPress={() => updateTeleprompter(null)} style={{ padding: 4 }}>
            <Icon name="close" size={14} color={theme.text3} />
          </Tap>
        </View>
      )}
      <View style={[row, { gap: 8 }]}>
        <IconButton icon={mode === 'voice' ? 'keyboard' : 'mic'} size={38} label={mode === 'voice' ? '切换键盘' : '切换语音'} onPress={() => {
          if (mode === 'text') Keyboard.dismiss();
          focusInput.current = mode === 'voice';
          setMode(mode === 'voice' ? 'text' : 'voice');
        }} />
        {mode === 'voice' ?
          <View
            accessibilityRole="button"
            accessibilityLabel="按住说英语"
            {...(recorder.busy ? {} : holdPanResponder.panHandlers)}
            style={{ ...grow, ...row, justifyContent: 'center', gap: 6, minHeight: 40, borderRadius: 20,
              borderWidth: 1,
              borderColor: cancelGesture ? '#FF453A' : recorder.recording ? theme.accent : theme.borderStrong,
              backgroundColor: cancelGesture ? 'rgba(255, 69, 58, 0.14)' : recorder.recording ? theme.accentTint : theme.surface,
              opacity: recorder.busy ? 0.55 : 1 }}>
            <Icon name="mic" size={15} color={cancelGesture ? theme.danger : theme.text} />
            <Label size={14} weight="600" style={{ color: cancelGesture ? theme.danger : theme.text }}>
              {cancelGesture ? '松开取消' : recorder.recording ? '松开发送' : recorder.busy ? '正在处理…' : '按住说英语'}
            </Label>
          </View> : <>
            <TextInput autoFocus={focusInput.current} value={input} onChangeText={value => { setInput(value); setNudge(false); }}
              placeholder={isEva ? '向 Eva 提问，或用中文告诉她你的称呼与爱好…' : '输入英文消息…'} placeholderTextColor={theme.text3}
              returnKeyType="send" submitBehavior="submit" autoCorrect={false} autoCapitalize="none" onSubmitEditing={() => void submit(input, 'text')}
              accessibilityLabel={isEva ? '向 Eva 提问' : '输入英文消息'}
              style={{ ...grow, paddingHorizontal: 13, minHeight: 40, color: theme.text, backgroundColor: theme.surface, borderColor: theme.borderStrong,
                borderWidth: 1, borderRadius: 20, fontSize: 14 }} />
            <Button text="发送" disabled={!input.trim()} style={{ minHeight: 40, paddingHorizontal: 12 }} onPress={() => void submit(input, 'text')} />
          </>}
        {!isEva && <Pill text="不会说" active={drawer} onPress={openHints} style={{ minHeight: 40, paddingHorizontal: 12 }} />}
      </View>
    </View>}
    {chunk && <ChunkSheet phrase={chunk} onClose={() => { media.stop(); setChunk(null); }} />}
  </KeyboardAvoidingView>;
}
