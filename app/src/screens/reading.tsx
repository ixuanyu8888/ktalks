import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAudioPlayerStatus } from 'expo-audio';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, type ApiReadingItem } from '../api';
import type { Routes } from '../navigation';
import { useAcknowledgeLearning, useSession } from '../session';
import { formatClockSeconds } from '../time';
import { Button, center, ChunkSheet, ChunkText, Dot, grow, Header, Icon, IconButton, Label, Panel, Pill, playChunk, ProgressLine,
  row, spread, Tag, Tap, useAudioOnScreen, Wave } from '../ui';

type ListenMode = 'bilingual' | 'en' | 'blind';
const LISTEN_MODES: ListenMode[] = ['bilingual', 'en', 'blind'];
const LISTEN_LABELS: Record<ListenMode, string> = {
  bilingual: '双语',
  en: '纯英',
  blind: '盲听',
};

export function Reading({ navigation }: NativeStackScreenProps<Routes, 'Reading'>) {
  useAcknowledgeLearning('Reading');
  const insets = useSafeAreaInsets();
  const { theme, progress, readings, readingsMeta, refreshReadings, loadMoreReadings, announce } = useSession();
  const [loadingMore, setLoadingMore] = useState(false);

  useFocusEffect(useCallback(() => {
    void refreshReadings();
  }, [refreshReadings]));

  async function handleLoadMore() {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      await loadMoreReadings();
    } catch {
      announce('暂时没有更多可读文章了');
    } finally {
      setLoadingMore(false);
    }
  }

  const startIndex = readings.findIndex(item => !item.isRead && !progress.read[item.order]);
  return <View style={{ flex: 1, backgroundColor: theme.bg }}>
    <Header title="每日阅读" onBack={() => navigation.goBack()} />
    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 28 + insets.bottom }}>
      <View style={{ ...spread, gap: 12, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 14, borderBottomColor: theme.border, borderBottomWidth: 1 }}>
        <View style={{ gap: 2, flexShrink: 1 }}>
          <Label size={12} tone="muted" weight="600">今日为你精选 {readings.length} 篇双语听力</Label>
          <Label size={20} weight="700">听读精选</Label>
        </View>
        <Pill icon="play" mode="inverse" style={{ minHeight: 36, paddingHorizontal: 14 }} text={'连播今日 ' + readings.length + ' 篇'}
          onPress={() => { if (readings.length) navigation.navigate('Article', { index: Math.max(0, startIndex), playlist: true }); }} />
      </View>
      {readings.map((article, index) => {
        const isRead = article.isRead || !!progress.read[article.order];
        return <Tap key={article.id} style={{ ...row, alignItems: 'flex-start', gap: 12, paddingHorizontal: 18,
          paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: theme.border }} onPress={() => navigation.navigate('Article', { index, playlist: false })}>
          <Label size={13} weight="700" tone="muted" style={{ width: 22, paddingTop: 2 }}>{article.num}</Label>
          <View style={[grow, { gap: 4 }]}>
            <View style={[row, { gap: 6, flexWrap: 'wrap' }]}>
              <Tag text={article.category} />
              <Label size={11} tone="muted">{article.durationMin} min</Label>
              {!!article.matchedChunkForms?.length && (
                <Label size={11} tone="dim" lines={1}>· 含词块：{article.matchedChunkForms[0]}</Label>
              )}
            </View>
            <Label size={15} weight="600" style={{ lineHeight: 20 }}>{article.enTitle}</Label>
            <Label size={12.5} tone="dim">{article.zhTitle}</Label>
          </View>
          {isRead && <View accessibilityLabel="已读" style={{ ...center, width: 18, height: 18, borderRadius: 9, backgroundColor: theme.accentTint, marginTop: 2 }}>
            <Icon name="check" size={11} />
          </View>}
        </Tap>;
      })}
      {readingsMeta.canLoadMore && readingsMeta.hasMoreUnread && (
        <View style={{ paddingTop: 18, alignItems: 'center' }}>
          <Pill
            text={loadingMore ? '正在为你挑选…' : '还想多看一点 · 再加 3 篇'}
            disabled={loadingMore}
            onPress={() => void handleLoadMore()}
          />
        </View>
      )}
    </ScrollView>
  </View>;
}

const articleBody = (article: ApiReadingItem) =>
  article.enTitle + '. ' + article.paragraphs.map(p => p.en).join(' ');

export function Article({ navigation, route }: NativeStackScreenProps<Routes, 'Article'>) {
  const insets = useSafeAreaInsets();
  const {
    theme, progress, media, update, announce, readings, chunksByForm, friendsById, defaultFriendId,
    collectPhrase, markMomentum, syncChatFromServer,
  } = useSession();
  const [index, setIndex] = useState(route.params.index);
  const [playlist, setPlaylist] = useState(route.params.playlist);
  const [listenMode, setListenMode] = useState<ListenMode>('bilingual');
  const [peekedParas, setPeekedParas] = useState<Record<string, boolean>>({});
  const [openingChat, setOpeningChat] = useState(false);
  const [speedIndex, setSpeedIndex] = useState(() => (progress.profile?.level === 'zero' ? 0 : 1));
  const [chunk, setChunk] = useState<string | null>(null);
  const status = useAudioPlayerStatus(media.player);
  const autoStart = useRef(route.params.playlist);
  const ended = useRef<string | null>(null);
  const [barWidth, setBarWidth] = useState(0);
  const article = readings[index];
  const speeds = [0.75, 1, 1.25];
  const speed = speeds[speedIndex];
  const key = 'article:' + index;
  const playing = media.key === key && status.playing;
  const [bookmark, setBookmark] = useState({ index: -1, seconds: 0, duration: 0 });
  const currentSec = media.key === key ? status.currentTime : (bookmark.index === index ? bookmark.seconds : 0);
  const totalSec = media.key === key && status.duration > 0 ? status.duration : (bookmark.index === index ? bookmark.duration : 0);
  const percentage = totalSec > 0 ? currentSec / totalSec : 0;
  useAudioOnScreen();

  const playArticleAudio = useCallback((target: ApiReadingItem, playKey: string, rate: number, allowToggle: boolean, resumeTime = 0) => {
    media.playSpeech(playKey, {
      text: articleBody(target),
      audioUrl: target.audioUrl,
      rate,
      toggle: allowToggle,
      startAt: resumeTime,
      callbacks: { background: true },
    });
  }, [media]);

  const playParagraph = useCallback((paraIdx: number, textEn: string, audioUrl?: string | null) => {
    media.playSpeech(`para:${index}:${paraIdx}`, {
      text: textEn,
      audioUrl,
      rate: speed,
      toggle: true,
      callbacks: { onFailure: () => announce('该段落音频暂不可用') },
    });
  }, [announce, index, media, speed]);

  function seekByDelta(deltaSec: number) {
    if (media.key !== key || status.duration <= 0) return;
    const next = Math.min(status.duration, Math.max(0, status.currentTime + deltaSec));
    void media.seekTo(next);
  }

  function seekByLocation(locationX: number) {
    if (media.key !== key || status.duration <= 0 || barWidth <= 0) return;
    const ratio = Math.min(1, Math.max(0, locationX / barWidth));
    void media.seekTo(ratio * status.duration);
  }

  useEffect(() => {
    if (!autoStart.current || !article) return;
    autoStart.current = false;
    if (navigation.isFocused()) {
      playArticleAudio(article, key, speed, false);
    }
  }, [article, index, key, navigation, playArticleAudio, speed]);

  useEffect(() => {
    if (!article || media.key !== key || !status.didJustFinish || !navigation.isFocused() || ended.current === key) return;
    ended.current = key;
    update(old => ({ ...old, read: { ...old.read, [article.order]: true } }));
    markMomentum({ trigger: 'STUDY_WARM', focusChunkId: article.chunks[0]?.chunkId });
    void api.markReadingRead(article.id).catch(() => undefined);
    if (playlist && index < readings.length - 1) {
      media.stop();
      autoStart.current = true;
      setIndex(index + 1);
    } else {
      setPlaylist(false);
      announce(playlist ? '今日双语听力已全部连播完成' : '本篇听读完成 · 已标记已读');
    }
  }, [announce, article, index, key, media.key, media.stop, navigation, playlist, readings.length, status.didJustFinish, update]);

  if (!article) {
    return <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <Header title="每日阅读" back="阅读" onBack={() => navigation.goBack()} />
    </View>;
  }

  function step(delta: number) {
    if (!readings.length) return;
    const next = (index + delta + readings.length) % readings.length;
    ended.current = null;
    autoStart.current = playing || playlist;
    media.stop();
    setBookmark({ index: -1, seconds: 0, duration: 0 });
    setPeekedParas({});
    setIndex(next);
  }
  function toggle() {
    if (!playing) ended.current = null;
    const resumeTime = media.key !== key && bookmark.index === index ? bookmark.seconds : 0;
    playArticleAudio(article, key, speed, true, resumeTime);
    setBookmark({ index: -1, seconds: 0, duration: 0 });
  }
  function openPhrase(phrase: string) {
    if (media.key === key) setBookmark({ index, seconds: status.currentTime, duration: status.duration });
    setChunk(phrase);
    const meta = chunksByForm[phrase.toLowerCase()];
    playChunk(media, phrase, 0.9, meta?.audioUrl);
  }
  function cycleListenMode() {
    const next = LISTEN_MODES[(LISTEN_MODES.indexOf(listenMode) + 1) % LISTEN_MODES.length];
    setListenMode(next);
    setPeekedParas({});
    announce(next === 'blind' ? '已切到纯盲听模式，点段落可随时偷看' : next === 'en' ? '已切到纯英模式' : '已切到中英双语模式');
  }

  const phrases = article.chunks.map(c => c.chunk.canonicalForm);
  const articleChunkIds = article.chunks.map(c => c.chunkId);
  const rawFriendId = article.practiceFriendId ?? defaultFriendId;
  const talkFriendId = (rawFriendId && friendsById[rawFriendId] ? rawFriendId : defaultFriendId) ?? null;
  const talkFriend = talkFriendId ? friendsById[talkFriendId] : undefined;

  async function chatAboutArticle() {
    if (!article || !talkFriendId || openingChat) return;
    setOpeningChat(true);
    try {
      media.stop();
      update(old => ({ ...old, read: { ...old.read, [article.order]: true } }));
      void api.markReadingRead(article.id).catch(() => undefined);
      const { conversation } = await api.openConversation(talkFriendId, {
        ...(articleChunkIds[0] ? { starterChunkId: articleChunkIds[0] } : {}),
        ...(articleChunkIds.length > 0 ? { starterChunkIds: articleChunkIds.slice(0, 2) } : {}),
        practiceContext: {
          source: 'READING',
          title: article.zhTitle,
          readingTitle: article.enTitle,
          readingSummary: article.zhTitle,
        },
      });
      const synced = await syncChatFromServer(talkFriendId, conversation.id);
      if (!synced) throw new Error('Sync failed');
      if (navigation.isFocused()) navigation.navigate('Chat', { id: talkFriendId, entry: '返回' });
    } catch {
      announce('暂时没能打开对话，请稍后再试');
    } finally {
      setOpeningChat(false);
    }
  }

  return <View style={{ flex: 1, backgroundColor: theme.bg }}>
    <Header title="每日阅读" back="阅读" onBack={() => navigation.goBack()} right={
      <Tap label={playlist ? '关闭连播' : '开启连播'} onPress={() => setPlaylist(!playlist)} style={{ ...row, minHeight: 28, gap: 6, paddingHorizontal: 10,
        borderRadius: 99, borderWidth: 1, borderColor: playlist ? 'transparent' : theme.borderStrong, backgroundColor: playlist ? theme.glassDark : theme.surface }}>
        {playlist && <Dot size={6} />}
        <Label size={11.5} weight="700" style={{ color: playlist ? theme.glassDarkText : theme.text }}>
          {playlist ? '连播中 · ' : ''}{index + 1} / {readings.length}
        </Label>
      </Tap>
    } />
    <ScrollView key={article.order} showsVerticalScrollIndicator={false} style={{ flex: 1 }}
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 18, paddingBottom: 36 }}>
      <View style={[row, { gap: 8, marginBottom: 10 }]}>
        <Tag text={article.category} />
        <Label size={12} tone="muted" style={grow}>
          {article.durationMin} min · {listenMode === 'blind' ? '盲听磨耳中 · 轻点段落可揭示' : '轻点词块可查义，按需收进笔记'}
        </Label>
      </View>
      <Label size={21} weight="700" style={{ lineHeight: 28, marginBottom: 6 }}>{article.enTitle}</Label>
      {listenMode === 'bilingual' ? (
        <Label size={14} tone="dim" style={{ marginBottom: 22 }}>{article.zhTitle}</Label>
      ) : (
        <View style={{ height: 14 }} />
      )}
      {article.paragraphs.map((paragraph, idx) => {
        const paraKey = `para:${index}:${idx}`;
        const paraPlaying = media.key === paraKey && status.playing;
        const masked = listenMode === 'blind' && !peekedParas[paraKey];
        return (
          <View
            key={idx}
            style={{
              gap: 8,
              marginBottom: 20,
              paddingLeft: paraPlaying ? 10 : 0,
              borderLeftWidth: paraPlaying ? 3 : 0,
              borderLeftColor: theme.accent,
            }}>
            <View style={{ ...row, alignItems: 'flex-start', gap: 10 }}>
              <View style={grow}>
                {masked ? (
                  <Tap
                    label={`揭示第 ${idx + 1} 段原文`}
                    onPress={() => setPeekedParas(prev => ({ ...prev, [paraKey]: true }))}
                    style={{ gap: 7, padding: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
                    <View style={{ height: 12, borderRadius: 5, width: '92%', backgroundColor: theme.surface2 }} />
                    <View style={{ height: 12, borderRadius: 5, width: '78%', backgroundColor: theme.surface2 }} />
                    <Label size={11.5} tone="muted">第 {idx + 1} 段盲听中 · 轻点查看原文</Label>
                  </Tap>
                ) : (
                  <ChunkText text={paragraph.en} size={16} phrases={phrases} onChunk={openPhrase} allowAnyWord />
                )}
              </View>
              <IconButton
                icon={paraPlaying ? 'pause' : 'play'}
                active={paraPlaying}
                size={26}
                label={`朗读第 ${idx + 1} 段`}
                onPress={() => playParagraph(idx, paragraph.en, paragraph.audioUrl)}
              />
            </View>
            {listenMode === 'bilingual' && <Label size={13.5} tone="dim" style={{ lineHeight: 23 }}>{paragraph.zh}</Label>}
          </View>
        );
      })}
      {!!talkFriendId && (
        <Panel style={{ marginTop: 6, gap: 10, borderRadius: 18 }}>
          <View style={[row, { gap: 6 }]}>
            <Dot size={7} />
            <Label size={12} weight="700">听完顺口聊 2 句（输入 → 开口）</Label>
          </View>
          <Label size={13} tone="dim" style={{ lineHeight: 19 }}>
            把这篇《{article.zhTitle}》里的表达马上拿去用，{talkFriend?.name ?? '好友'} 会顺着这篇话题向你提问。
          </Label>
          <Button
            disabled={openingChat}
            text={openingChat ? `正在把这篇话题发给 ${talkFriend?.name ?? '好友'}…` : `拿这篇去找 ${talkFriend?.name ?? '好友'} 聊 2 句`}
            onPress={() => void chatAboutArticle()}
          />
        </Panel>
      )}
    </ScrollView>
    <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 14), gap: 12, borderTopWidth: 1, borderTopColor: theme.border }}>
      <View style={[row, { gap: 10 }]}>
        <View style={{ width: 64 }}><Wave playing={playing} /></View>
        <Pressable
          accessibilityLabel="拖动调整播放进度"
          onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}
          onPress={(e) => seekByLocation(e.nativeEvent.locationX)}
          style={{ ...grow, paddingVertical: 8 }}>
          <ProgressLine value={percentage} height={4} />
        </Pressable>
        <Label size={11} weight="600" tone="muted" style={{ minWidth: 64, textAlign: 'right' }}>
          {totalSec > 0 ? `${formatClockSeconds(currentSec)}/${formatClockSeconds(totalSec)}` : `${index + 1}/${readings.length}`}
        </Label>
      </View>
      <View style={spread}>
        <View style={[row, { gap: 6 }]}>
          <Pill text={speed === 1 ? '1.0x' : speed + 'x'} onPress={() => {
            const next = (speedIndex + 1) % speeds.length;
            setSpeedIndex(next); media.changeRate(speeds[next]);
          }} />
          <Pill text="-5s" style={{ paddingHorizontal: 8 }} onPress={() => seekByDelta(-5)} />
        </View>
        <View style={[row, { gap: 14 }]}>
          <IconButton icon="backward" label="上一篇" size={34} onPress={() => step(-1)} />
          <IconButton icon={playing ? 'pause' : 'play'} mode="lime" label={playing ? '暂停阅读' : '播放阅读'} size={44} onPress={toggle} />
          <IconButton icon="forward" label="下一篇" size={34} onPress={() => step(1)} />
        </View>
        <View style={[row, { gap: 6 }]}>
          <Pill text="+5s" style={{ paddingHorizontal: 8 }} onPress={() => seekByDelta(5)} />
          <Pill text={LISTEN_LABELS[listenMode]} active={listenMode !== 'bilingual'} onPress={cycleListenMode} />
        </View>
      </View>
    </View>
    {chunk && (
      <ChunkSheet
        phrase={chunk}
        onClose={() => { media.stop(); setChunk(null); }}
        onCollect={(p) => {
          collectPhrase(p, 'READING', '每日阅读 · ' + article.num);
          markMomentum({ trigger: 'STUDY_WARM', focusChunkId: article.chunks[0]?.chunkId });
        }}
      />
    )}
  </View>;
}
