import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAudioPlayerStatus } from 'expo-audio';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api';
import { useHoldRecorder } from '../media';
import type { Routes } from '../navigation';
import { addNote, queuedSentences, type LessonFilter, type NoteStatus } from '../progress';
import { useAcknowledgeLearning, useSession } from '../session';
import { Badge, Button, center, ChunkSheet, ChunkText, Dot, Filters, grow, Header, Icon, IconButton, Label, Panel,
  Pill, playChunk, ProgressLine, row, Sheet, spread, Tag, Tap, useAudioOnScreen, Wave } from '../ui';

const speedLabel = (rate: number) => rate === 1 ? '1.0x' : rate + 'x';

function normalizeSpeechTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\b(i'm|we're|you're|they're|it's|that's|can't|won't|don't|didn't|let's|i'll|we'll|you'll)\b/g, (m) => ({
      "i'm": 'i am',
      "we're": 'we are',
      "you're": 'you are',
      "they're": 'they are',
      "it's": 'it is',
      "that's": 'that is',
      "can't": 'can not',
      "won't": 'will not',
      "don't": 'do not',
      "didn't": 'did not',
      "let's": 'let us',
      "i'll": 'i will',
      "we'll": 'we will',
      "you'll": 'you will',
    }[m] ?? m))
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

const DRILL_STOP_WORDS = new Set([
  'a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'for', 'by', 'with', 'and', 'or', 'but',
  'i', 'we', 'you', 'they', 'he', 'she', 'it', 'my', 'our', 'your', 'is', 'am', 'are', 'be',
  'do', 'does', 'did', 'can', 'could', 'will', 'would', 'should', 'please', 'just', 'that', 'this',
]);

function evaluateDrillSpeech(spoken: string, targetEn: string) {
  const clean = spoken.trim();
  const hanCount = (clean.match(/\p{Script=Han}/gu) ?? []).length;
  const latinCount = (clean.match(/[a-zA-Z]/g) ?? []).length;
  if (!clean || latinCount < 2 || hanCount > latinCount) {
    return {
      spoken: clean,
      matchedWords: [] as string[],
      score: 0,
      passed: false,
      feedbackZh: '没听清英文内容，请按住用英文把意思说出来',
      upgradeEn: null as string | null,
    };
  }
  const spokenSet = new Set(normalizeSpeechTokens(clean));
  const targetTokens = normalizeSpeechTokens(targetEn);
  const contentTargets = targetTokens.filter((t) => !DRILL_STOP_WORDS.has(t));
  const pool = contentTargets.length >= 2 ? contentTargets : targetTokens;
  const matchedWords: string[] = [];
  for (const tok of targetTokens) {
    if (spokenSet.has(tok) || [...spokenSet].some((s) => s.length >= 4 && tok.length >= 4 && (s.startsWith(tok.slice(0, 4)) || tok.startsWith(s.slice(0, 4))))) {
      matchedWords.push(tok);
    }
  }
  const contentHits = pool.filter((tok) =>
    spokenSet.has(tok) || [...spokenSet].some((s) => s.length >= 4 && tok.length >= 4 && (s.startsWith(tok.slice(0, 4)) || tok.startsWith(s.slice(0, 4)))),
  ).length;
  const score = contentHits / Math.max(1, pool.length);
  const passed = score >= 0.5;
  return {
    spoken: clean,
    matchedWords,
    score,
    passed,
    feedbackZh: passed ? '核心表达说出来了，挺顺口！' : '差一点点，试试把参考句里的核心词带出来再说一遍',
    upgradeEn: null as string | null,
  };
}

export function Words({ navigation }: NativeStackScreenProps<Routes, 'Words'>) {
  useAcknowledgeLearning('Words');
  const insets = useSafeAreaInsets();
  const {
    theme, dark, progress, update, media, announce,
    dailyWords, dailyWordsMeta, friendsById, defaultFriendId, refreshDailyWords, refreshChunks, markMomentum, syncChatFromServer,
  } = useSession();
  const [blind, setBlind] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [speed, setSpeed] = useState(() => (progress.profile?.level === 'zero' ? 0.75 : 1));
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [openingChat, setOpeningChat] = useState(false);
  const [shadowFeedback, setShadowFeedback] = useState<{ phrase: string; passed: boolean; spoken: string } | null>(null);
  const previousOrder = useRef('');
  const ratedIds = useRef(new Set<string>());

  useFocusEffect(useCallback(() => {
    void refreshDailyWords();
  }, [refreshDailyWords]));

  useEffect(() => {
    const order = dailyWords.map((word) => word.id).join('|');
    if (order === previousOrder.current) return;
    previousOrder.current = order;
    const pending = dailyWords.filter((word) => !ratedIds.current.has(word.id) &&
      word.userRating !== 'FUZZY' && word.userRating !== 'MASTERED').map((word) => word.id);
    setQueueIds((previous) => [
      ...previous.filter((id) => pending.includes(id)),
      ...pending.filter((id) => !previous.includes(id)),
    ]);
  }, [dailyWords]);

  const currentItem = dailyWords.find(w => w.id === queueIds[0]);
  const phrase = currentItem?.chunk.canonicalForm ?? '';
  const item = currentItem?.chunk;
  const totalCount = dailyWords.length;
  const finished = totalCount ? totalCount - queueIds.length : 0;
  const status = useAudioPlayerStatus(media.player);
  const playing = status.playing && media.key === 'word:' + phrase;
  const examplePlaying = status.playing && media.key === 'example:' + phrase;
  const hidden = blind && !revealed;
  const practiceFriend =
    (dailyWordsMeta.activeFriendId && friendsById[dailyWordsMeta.activeFriendId] ? dailyWordsMeta.activeFriendId : null) ??
    defaultFriendId;
  const practiceFriendName = practiceFriend ? (friendsById[practiceFriend]?.name ?? '好友') : '好友';
  const wordFriend = currentItem?.originFriendId && friendsById[currentItem.originFriendId]
    ? currentItem.originFriendId
    : practiceFriend;
  const wordFriendName = wordFriend ? (friendsById[wordFriend]?.name ?? '好友') : '好友';
  const currentNote = phrase ? progress.notes[phrase.toLowerCase()] : undefined;

  const shadowRecorder = useHoldRecorder(async (data) => {
    if (!phrase) return;
    let spoken = (data.transcript ?? '').trim();
    if (!spoken && data.audioBase64) {
      const asr = await api.transcribeAudio({
        audioBase64: data.audioBase64,
        format: 'm4a',
        friendId: wordFriend ?? undefined,
      }).catch(() => null);
      spoken = asr?.text?.trim() ?? '';
    }
    if (!spoken) {
      announce('没听清英文，按住对着麦克风再跟读一遍');
      return;
    }
    const evalRes = evaluateDrillSpeech(spoken, phrase);
    setShadowFeedback({ phrase, passed: evalRes.passed, spoken });
    if (evalRes.passed) {
      announce('发音很顺口！热身成功');
    } else {
      announce('差一点点，可以先听一遍再慢速跟读');
    }
  }, (reason) => {
    if (reason === 'denied') announce('麦克风未授权，可以先听发音热身');
    else if (reason === 'short') announce('按住把词块读完再松开');
    else announce('暂时无法录音，可以先听发音');
  }, media.stop, true);
  useAudioOnScreen();

  function playWord() {
    if (!phrase) return;
    media.playSpeech('word:' + phrase, { text: phrase, audioUrl: item?.audioUrl, rate: speed, toggle: true });
  }

  useEffect(() => {
    if (!phrase) return;
    setShadowFeedback(null);
    const timer = setTimeout(() => {
      if (navigation.isFocused()) {
        media.playSpeech('word:' + phrase, { text: phrase, audioUrl: item?.audioUrl, rate: speed, toggle: false });
      }
    }, 240);
    return () => clearTimeout(timer);
  }, [phrase, item?.audioUrl, navigation, media.playSpeech]); // Speed changes apply directly to the current clip.

  async function chatWithWord(
    targetChunkId?: string,
    targetTitle?: string,
    targetZh?: string,
    targetFriendId?: string | null,
  ) {
    const resolvedFriend = targetFriendId ?? wordFriend;
    const resolvedChunkId = targetChunkId ?? currentItem?.chunkId;
    if (!resolvedChunkId || !resolvedFriend || openingChat) return;
    setOpeningChat(true);
    try {
      media.stop();
      const { conversation } = await api.openConversation(resolvedFriend, {
        starterChunkId: resolvedChunkId,
        practiceContext: {
          source: 'WORDS',
          title: targetTitle ?? phrase,
          promptZh: targetZh ?? item?.zh,
        },
      });
      const synced = await syncChatFromServer(resolvedFriend, conversation.id);
      if (!synced) throw new Error('Conversation sync failed');
      if (navigation.isFocused()) navigation.navigate('Chat', { id: resolvedFriend, entry: '返回' });
    } catch {
      announce('暂时没能打开对话，请再试一次');
    } finally {
      setOpeningChat(false);
    }
  }

  function rate(value: 'unknown' | NoteStatus) {
    if (!currentItem || openingChat) return;
    media.stop();
    setRevealed(false);
    setShadowFeedback(null);
    const [head, ...rest] = queueIds;
    if (value === 'unknown') {
      const nextQueue = [...rest, head];
      setQueueIds(nextQueue);
      announce('已移至队尾稍后复刷');
      if (nextQueue[0] === head) {
        media.playSpeech('word:' + phrase, { text: phrase, audioUrl: item?.audioUrl, rate: speed, toggle: false });
      }
      void api.rateDailyWord(currentItem.id, 'UNKNOWN').catch(() => undefined);
      return;
    }

    ratedIds.current.add(currentItem.id);
    setQueueIds(rest);
    const categoryLabel = '每日单词 · ' + (item?.category ?? '高频词块');
    update(old => addNote(old, phrase, value, categoryLabel));
    markMomentum({ trigger: 'STUDY_WARM', focusChunkId: currentItem.chunkId });
    const apiRating = value === 'mastered' ? 'MASTERED' : 'FUZZY';
    void api.rateDailyWord(currentItem.id, apiRating)
      .then(() => Promise.all([refreshChunks(), refreshDailyWords()]))
      .catch(() => {
        ratedIds.current.delete(currentItem.id);
        setQueueIds((ids) => ids.includes(currentItem.id) ? ids : [currentItem.id, ...ids]);
        announce('这次没存上，可以再选一次');
      });
  }

  const ratings = [
    { value: 'unknown', text: '再听听', hint: '移至队尾', color: theme.text2, background: theme.surface, border: theme.borderStrong },
    { value: 'learning', text: '收进储备', hint: '浅黄储备', color: theme.yellowText, background: theme.yellowBg, border: theme.yellowBorder },
    { value: 'mastered', text: '会说了', hint: '标记热身', color: dark ? theme.accentText : theme.bg,
      background: dark ? theme.accent : theme.text, border: dark ? theme.accent : theme.text },
  ] as const;

  const firstWarmedWord = dailyWords.find((w) => w.userRating === 'FUZZY' || w.userRating === 'MASTERED') ?? dailyWords[0];

  return <View style={{ flex: 1, backgroundColor: theme.bg }}>
    <Header onBack={() => navigation.goBack()} titleNode={<View style={[row, { gap: 6 }]}>
      <Label size={15.5} weight="700">每日单词</Label>
      {totalCount > 0 && <Label size={12} tone="muted" weight="600">{Math.min(finished + 1, totalCount)} / {totalCount}</Label>}
    </View>} right={<Pill text="盲听模式" active={blind} onPress={() => { setBlind(!blind); setRevealed(false); }} />} />
    <ProgressLine value={totalCount > 0 ? finished / totalCount : 0} />
    <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
      contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 16, paddingTop: 18, paddingBottom: 24 + (item ? 0 : insets.bottom), gap: 12 }}>
      {item && finished >= 3 && !!practiceFriend && (
        <Tap
          disabled={openingChat}
          onPress={() => void chatWithWord(firstWarmedWord?.chunkId, firstWarmedWord?.chunk.canonicalForm, firstWarmedWord?.chunk.zh, practiceFriend)}
          style={{ ...spread, gap: 8, paddingVertical: 9, paddingHorizontal: 13, borderRadius: 13, backgroundColor: theme.accentTint, borderWidth: 1, borderColor: theme.accent }}>
          <Label size={12} weight="600" style={grow}>
            已热身 {finished} 个表达 · 够聊一轮了，去找 {practiceFriendName} 试说 1 句？
          </Label>
          <Label size={12} weight="700">去开口 →</Label>
        </Tap>
      )}
      {item ? <View style={{ paddingVertical: 20, paddingHorizontal: 18, backgroundColor: theme.bg, borderWidth: 1,
        borderColor: theme.borderStrong, borderRadius: 22, gap: 13, shadowColor: '#000000', shadowOpacity: 0.08, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } }}>
        <View style={[row, { gap: 5 }]}>
          <Icon name="sparkle" size={13} color={theme.text2} />
          <Label size={11.5} tone="dim" lines={1}>{currentItem.originHint}</Label>
        </View>
        {!!currentItem.originContext && (
          <View style={{ paddingVertical: 7, paddingHorizontal: 10, borderRadius: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
            <Label size={11.5} tone="dim" style={{ lineHeight: 17 }}>{currentItem.originContext}</Label>
          </View>
        )}
        <View style={spread}>
          <Tag text={item.category ?? '高频词块'} />
          <Badge status={currentNote?.status} voiceMastered={currentNote?.voiceMastered || currentItem.voiceMastered} />
        </View>
        {hidden ? <Tap label="揭示拼写与释义" onPress={() => setRevealed(true)} style={{ gap: 6 }}>
          <View style={{ height: 26, borderRadius: 7, width: '73%', backgroundColor: theme.surface2 }} />
          <View style={{ height: 13, borderRadius: 5, width: '58%', backgroundColor: theme.surface }} />
        </Tap> : <View style={{ gap: 4 }}><Label size={24} weight="700" style={{ letterSpacing: -0.5 }}>{phrase}</Label>
          <Label size={13} tone="dim">{item.ipa}</Label></View>}
        {hidden && <Pill text="盲听中 · 轻点揭示拼写与释义" style={{ alignSelf: 'flex-start' }} onPress={() => setRevealed(true)} />}
        <Panel style={{ ...row, gap: 10, padding: 11, paddingHorizontal: 13, borderRadius: 15 }}>
          <IconButton icon={playing ? 'pause' : 'play'} mode="inverse" active={playing} label={playing ? '暂停词块' : '播放词块'} onPress={playWord} />
          <View style={grow}><Wave playing={playing} /></View>
          <Pill text={speedLabel(speed)} onPress={() => { const next = speed === 1 ? 0.75 : 1; setSpeed(next); media.changeRate(next); }} />
        </Panel>
        {!hidden && <Label size={16} weight="600">{item.zh}</Label>}
        {item.exampleEn && <Panel style={{ gap: 8, borderRadius: 15 }}>
          <View style={spread}><Label size={11.5} tone="muted" weight="600">真实语境例句</Label>
            <Pill text={examplePlaying ? '暂停例句' : '听例句'} active={examplePlaying} onPress={() => media.playSpeech('example:' + phrase, { text: item.exampleEn ?? '', audioUrl: item.exampleAudioUrl, rate: speed, toggle: true })} />
          </View>
          {!hidden && <>
            <Label style={{ lineHeight: 22 }}>{item.exampleEn}</Label>
            <Label size={12.5} tone="dim" style={{ borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 6, lineHeight: 19 }}>{item.exampleZh}</Label>
          </>}
        </Panel>}
        {shadowFeedback && shadowFeedback.phrase === phrase && (
          <View style={{ paddingVertical: 8, paddingHorizontal: 11, borderRadius: 11,
            backgroundColor: shadowFeedback.passed ? theme.accentTint : theme.surface,
            borderWidth: 1, borderColor: shadowFeedback.passed ? theme.accent : theme.borderStrong }}>
            <Label size={12} weight="600" tone={shadowFeedback.passed ? 'ink' : 'yellow'}>
              {shadowFeedback.passed ? `跟读通过 · 听到：${shadowFeedback.spoken}` : `听到：${shadowFeedback.spoken} · 再慢一点试一次`}
            </Label>
          </View>
        )}
        <View style={[row, { gap: 8, flexWrap: 'wrap' }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="按住跟读一遍"
            disabled={shadowRecorder.busy || openingChat}
            onPressIn={() => void shadowRecorder.begin()}
            onPressOut={() => void shadowRecorder.end()}
            style={{ ...row, gap: 5, minHeight: 32, paddingHorizontal: 11, borderRadius: 999, borderWidth: 1,
              borderColor: shadowRecorder.recording ? theme.accent : theme.borderStrong,
              backgroundColor: shadowRecorder.recording ? theme.accentTint : theme.surface }}>
            <Icon name="mic" size={13} color={theme.text} />
            <Label size={12} weight="600">
              {shadowRecorder.recording ? '松开识别跟读…' : shadowRecorder.busy ? '识别中…' : '按住跟读一遍'}
            </Label>
          </Pressable>
          {!!wordFriend && <Pill text={openingChat ? '正在打开对话…' : `带着这句去找 ${wordFriendName} 聊`}
            icon="chat" disabled={openingChat} onPress={() => void chatWithWord()} />}
        </View>
      </View> : dailyWords.length === 0 ? <Label tone="muted" style={{ textAlign: 'center' }}>今日词块暂未加载</Label> : <Panel style={{ borderRadius: 22, alignItems: 'center', gap: 14, paddingVertical: 26, paddingHorizontal: 20 }}>
        <View style={{ ...center, width: 48, height: 48, borderRadius: 24, backgroundColor: theme.accent }}><Icon name="check" size={24} color={theme.accentText} /></View>
        <Label size={20} weight="700">今日 {totalCount} 个词块已热身完毕</Label>
        <Label size={13} tone="dim" style={{ textAlign: 'center', lineHeight: 20 }}>
          {dailyWordsMeta.activeTrackTitle
            ? `下一步去「每日句型 · ${dailyWordsMeta.activeTrackTitle}」把词块装进句子，或直接找 ${practiceFriendName} 开口点亮荧光绿。`
            : `接下来可以练句型，或直接找 ${practiceFriendName} 聊，用上刚练过的词块。`}
        </Label>
        <Button style={{ alignSelf: 'stretch' }} text="去「每日句型」装进句子" onPress={() => navigation.replace('Sentences')} />
        {!!practiceFriend && <Button style={{ alignSelf: 'stretch' }} primary={false} disabled={openingChat}
          text={openingChat ? '正在为对话备好场景…' : '带着今天词块去找 ' + practiceFriendName + ' 聊'}
          onPress={() => void chatWithWord(firstWarmedWord?.chunkId, firstWarmedWord?.chunk.canonicalForm, firstWarmedWord?.chunk.zh, practiceFriend)} />}
        <Pill text="再刷一遍" onPress={() => {
          ratedIds.current.clear();
          setQueueIds(dailyWords.filter(w => w.bucket !== 'COLLECTED').map(w => w.id));
          setRevealed(false);
        }} />
      </Panel>}
    </ScrollView>
    {!!item && <View style={{ ...row, gap: 10, paddingHorizontal: 16, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 16), borderTopWidth: 1, borderTopColor: theme.border }}>
      {ratings.map(rating => <Tap key={rating.value} disabled={openingChat} onPress={() => rate(rating.value)} style={{ ...grow, ...center, minHeight: 50,
        borderRadius: 14, borderWidth: 1, borderColor: rating.border, backgroundColor: rating.background, gap: 2 }}>
        <Label size={14} weight="700" style={{ color: rating.color }}>{rating.text}</Label>
        <Label size={10} style={{ color: rating.color, opacity: dark ? 0.72 : 1 }}>{rating.hint}</Label>
      </Tap>)}
    </View>}
  </View>;
}

function Step({ number, title, right }: { number: string; title: string; right?: React.ReactNode }) {
  return <View style={spread}><View style={[row, { gap: 6 }]}>
    <Dot /><Label size={11.5} weight="600">{number} · {title}</Label>
  </View>{right}</View>;
}

export function Sentences({ navigation }: NativeStackScreenProps<Routes, 'Sentences'>) {
  useAcknowledgeLearning('Sentences');
  const insets = useSafeAreaInsets();
  const {
    theme, progress, update, media, announce, tracks, friendsById, chunksByForm,
    refreshSentences, refreshDailyWords, refreshReadings, refreshChunks, collectPhrase, markMomentum, syncChatFromServer,
  } = useSession();
  const [speed, setSpeed] = useState(() => (progress.profile?.level === 'zero' ? 0.75 : 1));
  const [translation, setTranslation] = useState(true);
  const [review, setReview] = useState(false);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [openingPractice, setOpeningPractice] = useState(false);
  const [chunk, setChunk] = useState<string | null>(null);
  const [drill, setDrill] = useState<number | string | null>(null);
  const [revealedDrills, setRevealedDrills] = useState<Record<string, boolean>>({});
  const [drillFeedback, setDrillFeedback] = useState<Record<string, {
    spoken: string;
    matchedWords: string[];
    score: number;
    passed: boolean;
    feedbackZh?: string;
    upgradeEn?: string | null;
  }>>({});

  useFocusEffect(useCallback(() => {
    void refreshSentences();
    void refreshChunks();
    return () => setDrill(null);
  }, [refreshChunks, refreshSentences]));

  const track = tracks.find(t => t.id === progress.track) ?? tracks[0];
  const person = track ? (friendsById[track.friendId] ?? track.friend) : undefined;
  const lesson = track?.lessons.find(l => l.lessonNo === track.userProgress.currentLessonNo) ?? track?.lessons[0];
  const lessonChunks = lesson?.chunks.map(c => c.chunk.canonicalForm) ?? [];
  const lessonChunkIds = lesson?.chunks.map(c => c.chunkId) ?? [];

  const status = useAudioPlayerStatus(media.player);
  const key = track ? 'lesson:' + track.id : 'lesson:none';
  const playing = status.playing && media.key === key;
  const pendingSentences = queuedSentences(progress.notes);
  const queuedPhrase = pendingSentences[0];
  const queuedReply = queuedPhrase ? chunksByForm[queuedPhrase] : undefined;
  const words = Object.keys(progress.notes).filter(phrase => progress.notes[phrase].practiceQueueKind !== 'SENTENCE');
  const currentWord = words[reviewIndex % Math.max(1, words.length)] ?? lessonChunks[0] ?? '';
  const reviewPlaying = status.playing && media.key === 'review:' + currentWord;

  const recorder = useHoldRecorder(async (data) => {
    if (drill === null || !track || !lesson) return;

    let spoken = (data.transcript ?? '').trim();
    if (!spoken && data.audioBase64) {
      const asr = await api.transcribeAudio({
        audioBase64: data.audioBase64,
        format: 'm4a',
        friendId: track.friendId,
      }).catch(() => null);
      spoken = asr?.text?.trim() ?? '';
    }

    if (!spoken) {
      setDrill(null);
      announce('没听清英文内容，请按住说完再松开');
      return;
    }

    if (typeof drill === 'string') {
      const reply = chunksByForm[drill];
      if (!reply) {
        setDrill(null);
        return;
      }
      const spokenWords = normalizeSpeechTokens(spoken).join(' ');
      const originalWords = normalizeSpeechTokens(reply.canonicalForm).join(' ');
      const evaluation = evaluateDrillSpeech(spoken, reply.canonicalForm);
      if (!evaluation.passed || spokenWords === originalWords) {
        setDrill(null);
        announce('借用原句的表达，换一个细节再试一次');
        return;
      }
      try {
        await api.finishSentencePractice(reply.id);
        update(old => {
          const note = old.notes[drill];
          if (!note) return old;
          return { ...old, notes: { ...old.notes, [drill]: { ...note, queuedSentenceAt: undefined } } };
        });
        void refreshChunks();
        announce('已练完这句回复');
      } catch {
        announce('练习进度暂时没存上，请再试一次');
      } finally {
        setDrill(null);
      }
      return;
    }

    const index = drill;
    const drillKey = `${track.id}:${lesson.lessonNo}:${index}`;
    const targetEn = lesson.drills[index].en;
    const promptZh = lesson.drills[index].zh;
    const serverEval = await api.evaluateSentenceDrill({
      trackId: track.id,
      lessonNo: lesson.lessonNo,
      drillIndex: index,
      spoken,
      targetEn,
      promptZh,
      skeleton: lesson.skeleton,
      keyPhrases: lessonChunks,
    }).catch(() => null);

    const evaluation = serverEval
      ? {
          spoken,
          matchedWords: serverEval.matchedWords,
          score: serverEval.score,
          passed: serverEval.passed,
          feedbackZh: serverEval.feedbackZh,
          upgradeEn: serverEval.upgradeEn,
        }
      : evaluateDrillSpeech(spoken, targetEn);

    setDrillFeedback(prev => ({ ...prev, [drillKey]: evaluation }));
    if (!evaluation.passed) {
      setDrill(null);
      announce(evaluation.feedbackZh || '差一点点，试试把核心意思说完整再试一遍');
      return;
    }

    const nextDrills = { ...progress.drills, [drillKey]: true };
    const drillsDone = lesson.drills
      .map((_, i) => i)
      .filter(i => Boolean(nextDrills[`${track.id}:${lesson.lessonNo}:${i}`]));
    update(old => ({ ...old, drills: { ...old.drills, [drillKey]: true } }));
    media.playSpeech('drill:' + index, { text: targetEn, person, rate: 0.95, toggle: false });
    setDrill(null);
    announce(evaluation.feedbackZh || '很顺口！已练顺');
    markMomentum({ trigger: 'STUDY_WARM', focusChunkId: lesson.chunks[0]?.chunkId });
    void api.saveSentenceDrills(track.id, drillsDone, lesson.lessonNo).catch(() => undefined);
  }, reason => {
    setDrill(null);
    if (reason === 'denied') announce('麦克风未授权，点一下可以先听示范');
    else if (reason === 'short') announce('按住说完，再松开；点一下可听示范');
    else announce('暂时无法录音，点一下可以听示范');
  }, media.stop, true);
  useAudioOnScreen();

  if (!track || !lesson) {
    return <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <Header title="每日句型" onBack={() => navigation.goBack()} />
    </View>;
  }

  function switchLesson(nextLessonNo: number) {
    if (!track) return;
    media.stop();
    void api.activateSentenceTrack(track.id, nextLessonNo)
      .then(() => Promise.all([refreshSentences(), refreshDailyWords(), refreshReadings()]))
      .catch(() => announce('切换小节失败，请稍后再试'));
  }

  function openPhrase(phrase: string) {
    setChunk(phrase);
    const meta = chunksByForm[phrase.toLowerCase()];
    playChunk(media, phrase, 0.9, meta?.audioUrl);
  }
  function toggleReview() { if (review) media.stop(); setReview(!review); }
  function nextReview() {
    const next = reviewIndex + 1;
    const word = words[next % Math.max(1, words.length)] ?? lessonChunks[0] ?? '';
    setReviewIndex(next);
    if (word) {
      const meta = chunksByForm[word.toLowerCase()];
      media.playSpeech('review:' + word, { text: word, audioUrl: meta?.audioUrl, rate: 0.92, toggle: false });
    }
  }

  async function startLessonPractice() {
    if (!track || !lesson || openingPractice) return;
    setOpeningPractice(true);
    try {
      media.stop();
      const { conversation } = await api.openConversation(track.friendId, {
        ...(lessonChunkIds[0] ? { starterChunkId: lessonChunkIds[0] } : {}),
        ...(lessonChunkIds.length > 0 ? { starterChunkIds: lessonChunkIds.slice(0, 2) } : {}),
        practiceContext: {
          source: 'SENTENCE',
          title: track.title,
          promptZh: lesson.headline,
        },
      });
      const synced = await syncChatFromServer(track.friendId, conversation.id);
      if (!synced) throw new Error('Sync failed');
      if (navigation.isFocused()) navigation.navigate('Chat', { id: track.friendId, entry: '返回' });
    } catch {
      announce('暂时没能打开实战对话，请稍后再试');
    } finally {
      setOpeningPractice(false);
    }
  }

  const lessonIndex = track.lessons.findIndex(l => l.lessonNo === lesson.lessonNo);
  const prevLesson = lessonIndex > 0 ? track.lessons[lessonIndex - 1] : null;
  const nextLesson = lessonIndex >= 0 && lessonIndex < track.lessons.length - 1 ? track.lessons[lessonIndex + 1] : null;
  const lessonDrillsCompleted = lesson.drills.filter((_, i) => Boolean(progress.drills[`${track.id}:${lesson.lessonNo}:${i}`])).length;
  const allDrillsDone = lesson.drills.length > 0 && lessonDrillsCompleted >= lesson.drills.length;

  return <View style={{ flex: 1, backgroundColor: theme.bg }}>
    <Header onBack={() => navigation.goBack()} titleNode={<View style={{ ...grow, alignItems: 'center', gap: 3 }}>
      <Label size={14} lines={1} weight="700">{track.title}</Label>
      <View style={[row, { gap: 6, maxWidth: 124 }]}><View style={grow}><ProgressLine value={lesson.lessonNo / track.totalLessons} /></View>
        <Label size={10.5} tone="muted" weight="600">{lesson.lessonNo} / {track.totalLessons} 节</Label></View>
    </View>} right={<View style={[row, { gap: 6 }]}>
      <IconButton icon="headphones" label="随身词块复习" active={review} onPress={toggleReview} />
      <Pill text="换场景" onPress={() => { media.stop(); setSwitching(true); }} />
    </View>} />
    {review && !!currentWord && <View style={{ ...row, gap: 10, paddingVertical: 9, paddingHorizontal: 14, backgroundColor: theme.glassDark }}>
      <IconButton size={28} icon={reviewPlaying ? 'pause' : 'play'} mode="lime" label="随身词块播放"
        onPress={() => media.playSpeech('review:' + currentWord, { text: currentWord, audioUrl: chunksByForm[currentWord.toLowerCase()]?.audioUrl, rate: 0.92 })} />
      <View style={grow}><Label size={12} weight="600" lines={1} style={{ color: theme.glassDarkText }}>随身词块复习 · {currentWord}</Label>
        <Label size={10.5} style={{ color: theme.glassDarkText, opacity: 0.72 }}>{chunksByForm[currentWord.toLowerCase()]?.zh}</Label></View>
      <IconButton size={28} icon="forward" mode="glass" label="下一个词块" onPress={nextReview} />
    </View>}
    <View style={{ ...row, gap: 10, paddingVertical: 10, paddingHorizontal: 16, borderBottomColor: theme.border, borderBottomWidth: 1 }}>
      <IconButton icon={playing ? 'pause' : 'play'} active={playing} mode="inverse" label={playing ? '暂停句型' : '播放句型'}
        onPress={() => media.playSpeech(key, { text: lesson.en, audioUrl: lesson.audioUrl, person, rate: speed, toggle: true })} />
      <View style={grow}><Wave playing={playing} /></View>
      <Pill text={speedLabel(speed)} onPress={() => { const next = speed === 1 ? 0.75 : 1; setSpeed(next); media.changeRate(next); }} />
      <Pill text="译" active={translation} onPress={() => setTranslation(!translation)} />
    </View>
    <ScrollView key={`${track.id}:${lesson.lessonNo}`} showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 18, paddingHorizontal: 18, paddingTop: 18, paddingBottom: 44 + insets.bottom }}>
      <View style={{ gap: 12 }}>
        <Step number="01" title="听读输入" right={<Label size={11.5} tone="muted">点击词块查义收藏</Label>} />
        <Label size={17.5} weight="700" style={{ lineHeight: 25 }}>{lesson.headline}</Label>
        <Panel style={{ padding: 16, gap: 10 }}>
          <View style={spread}><Label size={11.5} tone="muted">{lesson.meta}</Label><Label size={11.5} tone="muted">场景语料</Label></View>
          <ChunkText text={lesson.en} phrases={lessonChunks} onChunk={openPhrase} />
          {translation && <Label size={13} tone="dim" style={{ borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 10, lineHeight: 22 }}>{lesson.zh}</Label>}
        </Panel>
      </View>
      <View style={{ gap: 12 }}>
        <Step number="02" title="句型内化" right={<View style={[row, { gap: 5 }]}>
          {lesson.drills.map((_, index) => <View key={index} style={{ width: 22, height: 4, borderRadius: 4,
            backgroundColor: progress.drills[`${track.id}:${lesson.lessonNo}:${index}`] ? theme.accent : theme.surface2 }} />)}
        </View>} />
        <Panel style={{ borderRadius: 14, paddingHorizontal: 16 }}>
          <Label size={15} weight="600" style={{ lineHeight: 23 }}>{lesson.skeleton.split(/\{\{(.+?)\}\}/).map((part, index) =>
            index % 2 === 1 ? <Label key={index} size={15} weight="600" style={{ backgroundColor: theme.accentTint }}>{part}</Label> : part)}</Label>
        </Panel>
        {lesson.drills.map((item, index) => {
          const drillKey = `${track.id}:${lesson.lessonNo}:${index}`;
          const done = !!progress.drills[drillKey];
          const fb = drillFeedback[drillKey];
          const matchedSet = new Set(fb?.matchedWords ?? []);
          const showSentence = done || Boolean(fb) || Boolean(revealedDrills[drillKey]);
          return <Panel key={index} style={{ borderRadius: 15, gap: 10 }}>
            <View style={[spread, { gap: 8, alignItems: 'flex-start' }]}>
              <Label size={13.5} weight="600" style={{ ...grow, lineHeight: 20 }}>{item.zh}</Label>
              {!done && (
                <Pill
                  text={showSentence ? '隐藏参考' : '看参考'}
                  onPress={() => setRevealedDrills(prev => ({ ...prev, [drillKey]: !prev[drillKey] }))}
                  style={{ minHeight: 24, paddingHorizontal: 8 }}
                />
              )}
            </View>
            {showSentence && (
              <View style={{ padding: 9, borderRadius: 9, backgroundColor: done ? theme.accentTint : theme.bg, borderWidth: 1, borderColor: done ? theme.accent : theme.borderStrong, gap: 4 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: theme.text, lineHeight: 19 }}>
                  {item.en.split(/(\b[A-Za-z0-9']+\b)/g).map((part, pIdx) => {
                    const cleanTok = part.toLowerCase().replace(/[^a-z0-9]/g, '');
                    const hit = cleanTok && matchedSet.has(cleanTok);
                    return hit ? (
                      <Text key={pIdx} style={{ backgroundColor: theme.accent, color: theme.accentText, fontWeight: '700' }}>{part}</Text>
                    ) : part;
                  })}
                </Text>
                {!!fb?.spoken && (
                  <Label size={11.5} tone={fb.passed ? 'dim' : 'yellow'}>
                    {fb.passed
                      ? `你说：${fb.spoken}${fb.feedbackZh ? ` · ${fb.feedbackZh}` : ''}`
                      : `听到：${fb.spoken} · ${fb.feedbackZh || '试试把意思说完整'}`}
                  </Label>
                )}
                {!!fb?.upgradeEn && (
                  <Label size={11.5} tone="muted">更顺口：{fb.upgradeEn}</Label>
                )}
              </View>
            )}
            <DrillControl done={done} active={drill === index && recorder.recording} busy={recorder.busy || (drill !== null && drill !== index)}
              preview={() => media.playSpeech('drill:' + index, { text: item.en, person, rate: 0.95, toggle: true })}
              begin={() => { setDrill(index); void recorder.begin(); }} end={() => void recorder.end()} />
          </Panel>;
        })}
      </View>
      <View style={{ gap: 12 }}>
        <Step number="03" title="实战检验" right={<Label size={11.5} tone="muted">{allDrillsDone ? '本节已练顺 · 直接验收' : '亲口用出点亮开口掌握'}</Label>} />
        <Button
          disabled={openingPractice}
          text={openingPractice
            ? `正在让 ${person?.name ?? track.friend.name} 发起本节场景…`
            : `带着本节表达去回复 ${person?.name ?? track.friend.name}（实战验收）`}
          onPress={() => void startLessonPractice()}
        />
        {queuedReply && <Panel key={queuedReply.id} style={{ borderRadius: 15, gap: 10 }}>
          <View style={spread}>
            <Label size={13} weight="700">练一句收下的回复</Label>
            <Label size={11.5} tone="muted">还有 {pendingSentences.length} 句</Label>
          </View>
          <Label size={12} tone="muted">{progress.notes[queuedPhrase].source}</Label>
          <Label size={15} weight="600">{queuedReply.canonicalForm}</Label>
          <Label size={12.5} tone="dim">{queuedReply.zh}</Label>
          <Label size={13}>换个对象说出同样的意思，再改一个细节，比如时间、地点或对象。</Label>
          <DrillControl done={false} active={drill === queuedPhrase && recorder.recording} busy={recorder.busy || (drill !== null && drill !== queuedPhrase)}
            preview={() => media.playSpeech('collected:' + queuedReply.id, { text: queuedReply.canonicalForm, audioUrl: queuedReply.audioUrl, rate: speed, toggle: true })}
            begin={() => { setDrill(queuedPhrase); void recorder.begin(); }} end={() => void recorder.end()} />
        </Panel>}
        {(prevLesson || nextLesson) && <View style={spread}>
          {prevLesson ? <Pill text={`← 上一节 (${prevLesson.lessonNo})`} onPress={() => switchLesson(prevLesson.lessonNo)} /> : <View />}
          {nextLesson && <Pill text={`下一节 (${nextLesson.lessonNo}/${track.totalLessons}) →`} onPress={() => switchLesson(nextLesson.lessonNo)} />}
        </View>}
      </View>
    </ScrollView>
    {switching && <Sheet onClose={() => setSwitching(false)}>
      <View style={spread}><View><Label size={16} weight="700">切换场景主线</Label>
        <Label size={11.5} tone="muted" style={{ marginTop: 2 }}>切换后每日单词与阅读也会自动对齐当前场景</Label></View>
        <Pill text="关闭" onPress={() => setSwitching(false)} />
      </View>
      <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 9 }}>
        {tracks.map(item => <Tap key={item.id} onPress={() => {
          media.stop();
          update(old => ({ ...old, track: item.id }));
          setSwitching(false);
          void api.activateSentenceTrack(item.id, item.userProgress.currentLessonNo)
            .then(() => Promise.all([refreshSentences(), refreshDailyWords(), refreshReadings()]))
            .catch(() => undefined);
        }} style={{ ...spread, gap: 10, padding: 14, borderRadius: 15, borderWidth: 1.5,
          backgroundColor: theme.surface, borderColor: item.id === track.id ? theme.accent : theme.border }}>
          <View style={grow}>
            <View style={[row, { gap: 6, flexWrap: 'wrap' }]}>
              <Label size={15} weight="700">{item.title}</Label>
              {item.recommended && <Tag text="推荐" />}
            </View>
            <Label size={12} tone="muted" style={{ marginTop: 2 }}>
              第 {item.userProgress.currentLessonNo}/{item.totalLessons} 节
              {typeof item.userProgress.completedLessonsCount === 'number' && item.userProgress.completedLessonsCount > 0
                ? ` · 已练完 ${item.userProgress.completedLessonsCount} 节`
                : ''} · 实战：{friendsById[item.friendId]?.name ?? item.friend.name}
            </Label></View>
          <Pill text={item.id === track.id ? '当前' : '切换'} active={item.id === track.id} />
        </Tap>)}
      </ScrollView>
    </Sheet>}
    {chunk && (
      <ChunkSheet
        phrase={chunk}
        onClose={() => { media.stop(); setChunk(null); }}
        onCollect={(p) => {
          collectPhrase(p, 'SENTENCE', '每日句型 · ' + track.title);
        }}
      />
    )}
  </View>;
}

function DrillControl({ done, active, busy, begin, end, preview }: {
  done: boolean; active: boolean; busy: boolean; begin: () => void; end: () => void; preview: () => void;
}) {
  const { theme } = useSession();
  const held = useRef(false);
  return <Pressable accessibilityRole="button" accessibilityLabel={done ? '重听示范' : '按住开口练习'}
    disabled={busy} delayLongPress={220}
    onPressIn={() => { held.current = false; }}
    onLongPress={() => { if (!done) { held.current = true; begin(); } }}
    onPressOut={() => { if (held.current) end(); }}
    onPress={() => { if (!held.current) preview(); }}
    style={{ ...center, minHeight: 40, paddingHorizontal: 8, borderRadius: 11, borderWidth: 1,
      backgroundColor: done ? theme.accent : active ? theme.accentTint : theme.bg, borderColor: done ? theme.accent : theme.borderStrong }}>
    <Label size={13} weight="600" style={{ color: done ? theme.accentText : theme.text }}>
      {active ? '松开结束练习' : done ? '已练习 · 点击重听示范' : '按住开口 · 轻点听示范'}
    </Label>
  </Pressable>;
}

export function Notes({ navigation, route }: NativeStackScreenProps<Routes, 'Notes'>) {
  useAcknowledgeLearning('Notes');
  const insets = useSafeAreaInsets();
  const {
    theme, progress, media, announce, friends, friendsById, recommendedFriendIds, serverUser, defaultFriendId, chunksByForm,
    starterSuggestions, collectPhrase, refreshChunks, removeNotePhrase, syncChatFromServer,
  } = useSession();
  const [filter, setFilter] = useState<LessonFilter>(route.params?.filter ?? 'all');
  const [search, setSearch] = useState('');
  const [openingId, setOpeningId] = useState<string | null>(null);
  const replayRequest = useRef(0);

  useFocusEffect(useCallback(() => {
    setFilter(route.params?.filter ?? 'all');
    void refreshChunks();
    return () => { replayRequest.current += 1; };
  }, [refreshChunks, route.params?.filter]));
  useAudioOnScreen();

  const entries = Object.entries(progress.notes);
  const mastered = entries.filter(([, note]) => note.voiceMastered).length;
  const searchLower = search.trim().toLowerCase();
  const visible = useMemo(() => entries.filter(([phrase, note]) => {
    if (filter === 'voice' && !note.voiceMastered) return false;
    if (filter === 'learning' && note.voiceMastered) return false;
    if (filter === 'mastered' && (note.voiceMastered || note.status !== 'mastered')) return false;
    if (!searchLower) return true;
    const meta = chunksByForm[phrase];
    return (
      phrase.includes(searchLower) ||
      (meta?.canonicalForm.toLowerCase().includes(searchLower) ?? false) ||
      (meta?.zh.toLowerCase().includes(searchLower) ?? false) ||
      note.source.toLowerCase().includes(searchLower)
    );
  }), [chunksByForm, entries, filter, searchLower]);
  const groups = [
    { title: '开口已掌握', entries: visible.filter(([, note]) => note.voiceMastered) },
    { title: '储备 / 热身中', entries: visible.filter(([, note]) => !note.voiceMastered) },
  ];
  const primaryId = defaultFriendId;
  const personName = primaryId ? (friendsById[primaryId]?.name ?? '好友') : '好友';
  const filters = [
    { key: 'all', text: '全部' }, { key: 'learning', text: '储备 / 热身' },
    { key: 'mastered', text: '已热身' }, { key: 'voice', text: '开口已掌握' },
  ] as const;

  const visibleStarters = useMemo(
    () =>
      starterSuggestions.filter(
        (c) => !progress.notes[c.canonicalForm.toLowerCase()],
      ),
    [progress.notes, starterSuggestions],
  );
  const showStarterPack = entries.length < 5 && !searchLower && filter === 'all' && visibleStarters.length > 0;

  function pickFriendForChunk(phrase: string) {
    const meta = chunksByForm[phrase];
    if (!friends.length) return { id: primaryId ?? '', name: personName };
    const personaType = serverUser?.personaType ?? null;
    const focusCircle = progress.profile?.circle ?? serverUser?.focusCircle ?? null;
    let best = (primaryId ? friendsById[primaryId] : undefined) ?? friends[0];
    let bestScore = -Infinity;
    for (const f of friends) {
      let score = 0;
      if (personaType === 'DAILY_DOMESTIC' && f.interactionMode !== 'CASUAL') {
        score -= 8;
      } else if (
        (personaType === 'GENERAL_WORK' || personaType === 'ABROAD_PREP') &&
        f.circle === 'TRADE' &&
        f.interactionMode === 'SCENARIO'
      ) {
        score -= 8;
      }
      if (recommendedFriendIds.includes(f.id)) score += 2.5;
      if (focusCircle && f.circle === focusCircle) score += 1.5;
      if (meta?.circle && f.circle === meta.circle) score += 3;
      if (meta?.domainTags?.length) {
        for (const tag of meta.domainTags) {
          if (f.domainTags.includes(tag)) score += 2;
        }
      }
      if (f.id === primaryId) score += 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = f;
      }
    }
    return { id: best.id, name: best.name };
  }

  async function practiceChunkWithFriend(phrase: string, friendId: string, explicitChunkId?: string, explicitZh?: string) {
    if (openingId || !friendId) return;
    const meta = chunksByForm[phrase.toLowerCase()];
    const chunkId = explicitChunkId ?? meta?.id;
    setOpeningId(phrase);
    try {
      media.stop();
      const { conversation } = await api.openConversation(friendId, {
        ...(chunkId ? { starterChunkId: chunkId } : {}),
        practiceContext: {
          source: 'NOTES',
          title: meta?.canonicalForm ?? phrase,
          promptZh: explicitZh ?? meta?.zh,
        },
      });
      await syncChatFromServer(friendId, conversation.id);
      navigation.navigate('Chat', { id: friendId, entry: '返回' });
    } catch {
      announce('暂时没能打开对话，请再试一次');
    } finally {
      setOpeningId(null);
    }
  }

  function confirmRemove(phrase: string, displayForm: string, chunkId?: string) {
    Alert.alert('移除词块', `确定把「${displayForm}」从生词笔记移除吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '移除',
        style: 'destructive',
        onPress: () => {
          void removeNotePhrase(phrase, chunkId)
            .then(() => announce('已从生词笔记移除'))
            .catch(() => announce('移除失败，请稍后重试'));
        },
      },
    ]);
  }

  function playStandard(phrase: string, audioUrl: string | null | undefined, request: number, isFallback = false) {
    const unavailable = () => {
      if (request === replayRequest.current) announce('暂时无法播放示范音');
    };
    const callbacks = {
      onFailure: unavailable,
      onStart: isFallback ? () => { if (request === replayRequest.current) announce('已为你播放标准示范音'); } : undefined,
    };
    media.playSpeech('chunk:' + phrase, {
      text: phrase,
      audioUrl,
      rate: 0.9,
      toggle: false,
      callbacks,
    });
  }

  function playOriginal(phrase: string, uri?: string, audioUrl?: string | null) {
    const request = ++replayRequest.current;
    const fallback = () => playStandard(phrase, audioUrl, request, true);
    if (!uri) {
      fallback();
      return;
    }
    media.play('original:' + phrase, { uri }, 1, false, 0, { onFailure: fallback });
  }

  return <View style={{ flex: 1, backgroundColor: theme.bg }}>
    <Header back="返回" title="学习记录" onBack={() => navigation.goBack()} />
    <View style={[row, { gap: 10, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 }]}>
      <Panel style={{ ...grow, gap: 5 }}>
        <View style={[row, { gap: 6 }]}>
          <View style={{ ...center, width: 23, height: 23, borderRadius: 12, backgroundColor: theme.accent }}>
            <Icon name="mic" size={13} color={theme.accentText} />
          </View>
          <Label size={24} weight="700">{mastered}</Label>
        </View>
        <Label size={12} tone="muted" weight="600">开口已掌握</Label>
      </Panel>
      <Panel style={{ ...grow, gap: 5 }}>
        <Label size={24} weight="700">{entries.length - mastered}</Label>
        <Label size={12} tone="muted" weight="600">储备 / 热身中</Label>
      </Panel>
    </View>
    <Filters values={filters.map(item => ({ text: item.text, active: filter === item.key, onPress: () => setFilter(item.key) }))} />
    <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="搜索英文或中文词块…"
        placeholderTextColor={theme.text3}
        clearButtonMode="while-editing"
        style={{
          height: 36,
          paddingHorizontal: 12,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: theme.border,
          backgroundColor: theme.surface,
          color: theme.text,
          fontSize: 13,
        }}
      />
    </View>
    <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 16, paddingTop: 4, paddingBottom: 20, gap: 16 }}>
      {groups.filter(group => group.entries.length > 0).map(group => <View key={group.title} style={{ gap: 8 }}>
        <Label size={12} weight="700" tone="muted">{group.title}</Label>
        {group.entries.map(([phrase, note]) => {
          const meta = chunksByForm[phrase];
          const displayForm = meta?.canonicalForm ?? phrase;
          const targetFriend = pickFriendForChunk(phrase);
          return <Panel key={phrase} style={{ padding: 0, borderRadius: 14 }}>
            <Tap style={{ gap: 4, padding: 13 }} onPress={() => playStandard(displayForm, meta?.audioUrl, ++replayRequest.current)}>
              <View style={[spread, { gap: 8 }]}>
                <Label size={15} weight="700" style={grow}>{displayForm}</Label>
                <Badge status={note.status} voiceMastered={note.voiceMastered} />
              </View>
              {meta?.zh && <Label size={13.5}>{meta.zh}</Label>}
              <Label size={11} tone="muted">{meta?.ipa ? meta.ipa + ' · ' : ''}{note.source}</Label>
            </Tap>
            <View style={{ ...spread, gap: 8, marginHorizontal: 13, paddingBottom: 11 }}>
              {targetFriend.id ? (
                <Pill
                  icon="chat"
                  text={openingId === phrase ? '正在打开…' : `找 ${targetFriend.name} 聊`}
                  disabled={Boolean(openingId)}
                  onPress={() => void practiceChunkWithFriend(phrase, targetFriend.id)}
                  style={{ minHeight: 26, paddingHorizontal: 10 }}
                />
              ) : <View />}
              <Pill
                text="移除"
                onPress={() => confirmRemove(phrase, displayForm, meta?.id)}
                style={{ minHeight: 26, paddingHorizontal: 9 }}
              />
            </View>
            {note.lastSpokenEn && <View style={{ gap: 7, marginHorizontal: 13, paddingTop: 8, paddingBottom: 12, borderTopWidth: 1, borderTopColor: theme.border }}>
              <Label size={12.5} tone="dim">你说过：{note.lastSpokenEn}</Label>
              <Pill text="听我的原声" icon="headphones" style={{ alignSelf: 'flex-start' }}
                onPress={() => playOriginal(displayForm, note.lastVoiceUri, meta?.audioUrl)} />
            </View>}
          </Panel>;
        })}
      </View>)}
      {showStarterPack && (
        <View style={{ gap: 8 }}>
          <Label size={12} weight="700" tone="muted">为你备好的起手表达（点按听音或收进笔记）</Label>
          {visibleStarters.map((starterChunk) => {
            const key = starterChunk.canonicalForm.toLowerCase();
            const targetFriend = pickFriendForChunk(key);
            return (
              <Panel key={starterChunk.id} style={{ padding: 0, borderRadius: 14 }}>
                <Tap
                  style={{ gap: 4, padding: 13 }}
                  onPress={() => playStandard(starterChunk.canonicalForm, starterChunk.audioUrl, ++replayRequest.current)}>
                  <View style={[spread, { gap: 8 }]}>
                    <Label size={15} weight="700" style={grow}>{starterChunk.canonicalForm}</Label>
                    <Tag text={starterChunk.category ?? '起手高频'} />
                  </View>
                  <Label size={13.5}>{starterChunk.zh}</Label>
                  {starterChunk.ipa && <Label size={11} tone="muted">{starterChunk.ipa}</Label>}
                </Tap>
                <View style={{ ...spread, gap: 8, marginHorizontal: 13, paddingBottom: 11 }}>
                  <Pill
                    text="+ 收进笔记"
                    onPress={() => {
                      collectPhrase(starterChunk.canonicalForm, 'ONBOARDING', '起手高频表达');
                    }}
                    style={{ minHeight: 26, paddingHorizontal: 10 }}
                  />
                  {targetFriend.id ? (
                    <Pill
                      icon="chat"
                      text={openingId === key ? '正在打开…' : `找 ${targetFriend.name} 试说`}
                      disabled={Boolean(openingId)}
                      onPress={() => void practiceChunkWithFriend(key, targetFriend.id, starterChunk.id, starterChunk.zh)}
                      style={{ minHeight: 26, paddingHorizontal: 10 }}
                    />
                  ) : <View />}
                </View>
              </Panel>
            );
          })}
        </View>
      )}
      {visible.length === 0 && !showStarterPack && <Label size={13} tone="muted" style={{ textAlign: 'center', marginTop: 36 }}>
        {filter === 'voice' ? '在聊天里独立说出的词块，会出现在这里' : '这里还没有词块'}
      </Label>}
    </ScrollView>
    {!!primaryId && (
      <View style={{ padding: 16, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 16), borderTopWidth: 1, borderTopColor: theme.border }}>
        <Button text={`去找 ${personName} 聊聊`} onPress={() => navigation.navigate('Chat', { id: primaryId, entry: '返回' })} />
      </View>
    )}
  </View>;
}
