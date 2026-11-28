import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAudioPlayerStatus } from 'expo-audio';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api';
import { circles, type Circle, type Friend } from '../content';
import { type Routes } from '../navigation';
import { hasNewLearningItems, queuedSentences } from '../progress';
import { useSession } from '../session';
import { formatFriendCityTime, formatRelativeChatTime } from '../time';
import { Avatar, Button, center, Dot, Filters, grow, Icon, IconButton, Label, Pill, row, Sheet, spread, Tag, Tap, useAudioOnScreen, type IconName } from '../ui';
import { MeTab } from './me';

type Props = NativeStackScreenProps<Routes, 'Home'>;
type Tab = 'chats' | 'contacts' | 'me';

function ListRow({ title, role, time, subtitle, icon, friend, tag, unread, expanded, status, rightSlot, onPress, onLongPress }: {
  title: string; role?: string; time?: string; subtitle: string; icon?: IconName; status?: string;
  friend?: Friend; tag?: string; unread?: boolean; expanded?: boolean; rightSlot?: ReactNode; onPress: () => void; onLongPress?: () => void;
}) {
  const { theme } = useSession();
  const pinned = friend?.id === 'eva';
  const label = expanded !== undefined
    ? [title, subtitle, status, expanded ? '收起' : '展开'].filter(Boolean).join('，')
    : unread ? `${title}，有新内容` : undefined;
  return <Tap onPress={onPress} onLongPress={onLongPress} expanded={expanded} label={label} style={{ ...row, gap: 12, paddingVertical: 11, paddingHorizontal: 18,
    borderBottomWidth: 1, borderBottomColor: theme.border, backgroundColor: pinned ? theme.surface : theme.bg }}>
    <Avatar avatarId={friend?.id} initial={friend?.initial} icon={icon} eva={pinned} accent={expanded !== undefined} />
    <View style={[grow, { gap: 4 }]}>
      <View style={[spread, { gap: 8 }]}>
        <View style={[row, grow, { gap: 6 }]}>
          <Label size={15.5} weight="600" lines={1}>{title}</Label>
          {role && <Label size={12} tone="muted" lines={1} style={{ flexShrink: 1 }}>{role}</Label>}
          {tag && <Tag text={tag} />}
          {status && <View style={{ ...row, gap: 4, flexShrink: 1, paddingVertical: 2, paddingHorizontal: 6,
            borderRadius: 6, backgroundColor: theme.accentTint }}>
            <Dot size={5} />
            <Label size={11} weight="700" tone="accent" style={{ flexShrink: 1 }}>{status}</Label>
          </View>}
        </View>
        {expanded === undefined
          ? time && <Label size={11} tone="muted" lines={1}>{time}</Label>
          : <View style={[row, { gap: 3 }]}>
            <Label size={12} tone="dim">{expanded ? '收起' : '展开'}</Label>
            <Icon name={expanded ? 'up' : 'down'} color={theme.text2} size={17} />
          </View>}
      </View>
      <View style={[spread, { gap: 8 }]}>
        <Label size={13} tone="dim" lines={1} style={grow}>{subtitle}</Label>
        {unread && <Dot size={8} />}
      </View>
    </View>
    {rightSlot}
  </Tap>;
}

function LearningRow({ title, subtitle, icon, pending, unread, onPress }: {
  title: string; subtitle: string; icon: IconName; pending?: string; unread: boolean; onPress: () => void;
}) {
  const { theme } = useSession();
  const label = [title, subtitle, pending, unread ? '有新内容' : ''].filter(Boolean).join('，');
  return <Tap onPress={onPress} label={label} style={{ ...row, gap: 10, minHeight: 52, paddingVertical: 7 }}>
    <Avatar icon={icon} size={34} />
    <View style={[grow, { gap: 2 }]}>
      <Label size={14} weight="700">{title}</Label>
      <Label size={12.5} tone="dim" lines={2}>{subtitle}</Label>
    </View>
    {pending
      ? <View style={{ maxWidth: '36%', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 7, backgroundColor: theme.accentTint }}>
        <Label size={12} tone="accent" weight="700">{pending}</Label>
      </View>
      : unread && <Dot size={7} />}
    <Icon name="next" size={16} color={theme.text3} />
  </Tap>;
}

function MessageList({ open, learningExpanded, toggleLearning }: {
  open: Props['navigation']['navigate']; learningExpanded: boolean; toggleLearning: () => void;
}) {
  const {
    theme, progress, update, now, backendOnline, friendsById, defaultFriendId, evaPinnedPreview,
    dailyWords, tracks, readings, learningItems, refreshAll, announce,
  } = useSession();
  const [refreshing, setRefreshing] = useState(false);
  const [actionFriendId, setActionFriendId] = useState<string | null>(null);
  const track = tracks.find(item => item.id === progress.track) ?? tracks[0];
  const lesson = track?.lessons.find(l => l.lessonNo === track.userProgress.currentLessonNo) ?? track?.lessons[0];
  const baseWords = dailyWords.filter(w => w.bucket !== 'COLLECTED');
  const completedWords = baseWords.filter(w => w.userRating === 'FUZZY' || w.userRating === 'MASTERED').length;
  const totalWords = baseWords.length;
  const pendingCollectedWords = dailyWords.filter(w => w.bucket === 'COLLECTED' &&
    w.userRating !== 'FUZZY' && w.userRating !== 'MASTERED').length;
  const pendingSentences = queuedSentences(progress.notes).length;
  const chatGapCount = dailyWords.filter(w => w.bucket === 'CHAT_GAP' && w.userRating !== 'FUZZY' && w.userRating !== 'MASTERED').length;
  const pendingLearning = pendingCollectedWords + pendingSentences + chatGapCount;
  const learningSummary = learningExpanded && track ? `练习场景 · ${track.title}` : '每日单词 · 每日句型 · 每日阅读';
  const wordsNew = hasNewLearningItems(learningItems.Words, progress.seenLearning.Words);
  const sentencesNew = hasNewLearningItems(learningItems.Sentences, progress.seenLearning.Sentences);
  const readingNew = hasNewLearningItems(learningItems.Reading, progress.seenLearning.Reading);
  const hasNewLearning = wordsNew || sentencesNew || readingNew;
  const learningStatus = pendingLearning > 0 ? `${pendingLearning} 项待练` : hasNewLearning ? '有新内容' : undefined;
  const wordsSubtitle = totalWords > 0
    ? `已练 ${completedWords}/${totalWords} 个词块`
    : '练习聊天常用词块';
  const learningDivider = { height: 1, backgroundColor: theme.border };
  const sentencesSubtitle = track
    ? `第 ${lesson?.lessonNo ?? 1} 节，共 ${track.totalLessons} 节`
    : '练习场景常用句型';

  const activeIds = Object.keys(progress.chats)
    .filter(id => id !== 'eva' && !progress.chats[id]?.archived)
    .sort((a, b) => {
      const ta = progress.chats[a]?.lastMessageAt ? new Date(progress.chats[a].lastMessageAt!).getTime() : 0;
      const tb = progress.chats[b]?.lastMessageAt ? new Date(progress.chats[b].lastMessageAt!).getTime() : 0;
      return tb - ta;
    });
  const ids = activeIds.length > 0 ? activeIds : (defaultFriendId ? [defaultFriendId] : []);

  async function handleRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await refreshAll();
    } catch {
      announce('暂时连不上服务器，请稍后再试');
    } finally {
      setRefreshing(false);
    }
  }

  const actionFriend = actionFriendId ? friendsById[actionFriendId] : null;
  const actionChat = actionFriendId ? progress.chats[actionFriendId] : null;

  function renderPerson(id: string) {
    const friend = friendsById[id];
    const chat = progress.chats[id];
    if (!friend || chat?.archived) return null;
    const last = [...(chat?.messages ?? [])].reverse().find((m) => m.kind !== 'scene_brief');
    const showFirstZhGist = id !== 'eva' && !chat?.rounds && last?.kind === 'voice' && Boolean(last.zh);
    const en =
      (showFirstZhGist ? last?.zh : last?.en) ??
      chat?.lastPreview ??
      (id === 'eva' ? (evaPinnedPreview || friend.openerEn) : friend.openerEn);
    const isVoice = last ? last.kind === 'voice' : (friend.kind !== 'TEACHER' && !chat?.lastPreview);
    const sec = last?.seconds ?? friend.openerSec;
    const isScenarioUnstarted = id !== 'eva' && friend.kind !== 'TEMP' && friend.interactionMode === 'SCENARIO' && !chat?.rounds;
    const tag = id === 'eva'
      ? '置顶'
      : friend.kind === 'TEMP'
        ? '临时'
        : isScenarioUnstarted
          ? '情景'
          : undefined;
    return <ListRow key={id} title={friend.name} role={friend.roleLabel} friend={friend}
      tag={tag}
      subtitle={(isVoice ? '[语音 ' + sec + '″] ' : '') + en.replace(/\n/g, ' ')}
      time={formatRelativeChatTime(chat?.lastMessageAt, now)}
      unread={Boolean(chat?.unread)}
      onLongPress={id !== 'eva' ? () => setActionFriendId(id) : undefined}
      onPress={() => open('Chat', { id, entry: '对话' })} />;
  }
  return <>
    <ScrollView
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor={theme.accent} />}>
      {!backendOnline && (
        <View style={{ ...spread, marginHorizontal: 16, marginTop: 8, marginBottom: 4, padding: 10, paddingHorizontal: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
          <Label size={12} tone="dim">暂时连不上服务器，当前显示离线缓存</Label>
          <Pill text={refreshing ? '重连中…' : '重试'} onPress={() => void handleRefresh()} />
        </View>
      )}
      {renderPerson('eva')}
      <ListRow title="学习" icon="notes" subtitle={learningSummary}
        expanded={learningExpanded} status={learningExpanded ? undefined : learningStatus} onPress={toggleLearning} />
      {learningExpanded && <View style={{ paddingLeft: 30, paddingRight: 18,
        borderBottomWidth: 1, borderBottomColor: theme.border }}>
        <LearningRow title="每日单词" icon="words" unread={wordsNew}
          subtitle={chatGapCount ? `${wordsSubtitle} · ${chatGapCount} 个待复习` : wordsSubtitle}
          pending={pendingCollectedWords ? `${pendingCollectedWords} 个待练` : undefined} onPress={() => open('Words')} />
        <View style={learningDivider} />
        <LearningRow title="每日句型" icon="sentences" subtitle={sentencesSubtitle} unread={sentencesNew}
          pending={pendingSentences ? `${pendingSentences} 句待练` : undefined} onPress={() => open('Sentences')} />
        <View style={learningDivider} />
        <LearningRow title="每日阅读" icon="reading" unread={readingNew} onPress={() => open('Reading')}
          subtitle={readings.length ? `${readings.length} 篇双语听读` : '双语听读练习'} />
      </View>}
      {ids.map(renderPerson)}
    </ScrollView>
    {actionFriendId && actionFriend && (
      <Sheet onClose={() => setActionFriendId(null)}>
        <View style={spread}>
          <Label size={16} weight="700">{actionFriend.name} · {actionFriend.roleLabel}</Label>
          <Pill text="关闭" onPress={() => setActionFriendId(null)} />
        </View>
        {actionChat?.unread && actionChat.conversationId && (
          <Button
            primary={false}
            text="标为已读"
            onPress={() => {
              const convId = actionChat.conversationId!;
              const fid = actionFriendId;
              setActionFriendId(null);
              update(old => ({
                ...old,
                chats: { ...old.chats, [fid]: { ...old.chats[fid], unread: false } },
              }));
              void api.markConversationRead(convId).catch(() => undefined);
            }}
          />
        )}
        <Button
          primary={false}
          text="暂时归档隐藏"
          onPress={() => {
            const convId = actionChat?.conversationId;
            const fid = actionFriendId;
            setActionFriendId(null);
            update(old => ({
              ...old,
              chats: { ...old.chats, [fid]: { ...old.chats[fid], unread: false, archived: true } },
            }));
            if (convId) {
              void api.archiveConversation(convId).catch(() => undefined);
            }
            announce('已归档隐藏，随时可在人脉页重新开聊');
          }}
        />
      </Sheet>
    )}
  </>;
}

function Contacts({ open, value, onChange }: { open: Props['navigation']['navigate']; value: Circle | 'all'; onChange: (circle: Circle | 'all') => void }) {
  const { theme, friends, friendsById, recommendedFriendIds, serverUser, progress, now, media, announce } = useSession();
  const [search, setSearch] = useState('');
  const status = useAudioPlayerStatus(media.player);
  const searchLower = search.trim().toLowerCase();

  const filteredFriends = useMemo(() => {
    if (!searchLower) return friends;
    return friends.filter((f) =>
      f.name.toLowerCase().includes(searchLower) ||
      f.roleLabel.toLowerCase().includes(searchLower) ||
      (f.city?.toLowerCase().includes(searchLower) ?? false) ||
      (f.bio?.toLowerCase().includes(searchLower) ?? false),
    );
  }, [friends, searchLower]);

  const recommendedFriends = useMemo(
    () =>
      recommendedFriendIds
        .map((id) => friendsById[id])
        .filter((f): f is Friend => Boolean(f && f.kind === 'FRIEND')),
    [friendsById, recommendedFriendIds],
  );

  const activeCircle = progress.profile?.circle ?? serverUser?.focusCircle;
  const orderedCircles = useMemo(() => {
    if (!activeCircle) return circles;
    return [...circles].sort((a, b) => (a.id === activeCircle ? -1 : b.id === activeCircle ? 1 : 0));
  }, [activeCircle]);

  const countOf = (circle: Circle) => filteredFriends.filter(f => f.circle === circle).length;

  function playAudition(friend: Friend) {
    media.playSpeech(`audition:${friend.id}`, {
      text: friend.openerEn,
      audioUrl: friend.openerAudioUrl,
      person: friend,
      rate: 1,
      toggle: true,
      callbacks: { onFailure: () => announce('试听音频暂不可用') },
    });
  }

  return <>
    <View style={{ paddingHorizontal: 16, paddingTop: 6, paddingBottom: 4 }}>
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="搜索好友姓名、身份或城市…"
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
    <Filters values={[
      { text: `全部 (${filteredFriends.length})`, active: value === 'all', onPress: () => onChange('all') },
      ...orderedCircles.map(circle => ({ text: `${circle.filter} (${countOf(circle.id)})`, active: circle.id === value, onPress: () => onChange(circle.id) })),
    ]} />
    <ScrollView key={value} showsVerticalScrollIndicator={false}>
      {value === 'all' && !searchLower && recommendedFriends.length > 0 && (
        <View>
          <View style={{ paddingHorizontal: 18, paddingVertical: 8, backgroundColor: theme.surface }}>
            <Label size={11.5} weight="700" tone="dim">
              为你推荐 · 贴合你的资料卡 ({recommendedFriends.length})
            </Label>
          </View>
          {recommendedFriends.map((friend) => {
            const auditionPlaying = media.key === `audition:${friend.id}` && status.playing;
            return (
              <ListRow
                key={`rec-${friend.id}`}
                title={friend.name}
                role={`${friend.roleLabel} · ${friend.accent === 'UK' ? '英音' : '美音'}`}
                friend={friend}
                tag={friend.interactionMode === 'CASUAL' ? '日常' : '情景'}
                time={formatFriendCityTime(friend.city, now) ?? friend.city ?? undefined}
                subtitle={friend.bio ?? ''}
                rightSlot={
                  <IconButton
                    icon={auditionPlaying ? 'pause' : 'play'}
                    active={auditionPlaying}
                    size={28}
                    label={`试听 ${friend.name} 声音`}
                    onPress={() => playAudition(friend)}
                  />
                }
                onPress={() => open('Chat', { id: friend.id, entry: '人脉' })}
              />
            );
          })}
        </View>
      )}
      {orderedCircles.filter(circle => value === 'all' || value === circle.id).map(circle => {
        const groupFriends = filteredFriends.filter(friend => friend.circle === circle.id);
        if (!groupFriends.length) return null;
        return <View key={circle.id}>
          <View style={{ paddingHorizontal: 18, paddingVertical: 8, backgroundColor: theme.surface }}>
            <Label size={11.5} weight="700" tone="muted">{circle.filter} ({groupFriends.length})</Label>
          </View>
          {groupFriends.map(friend => {
            const auditionPlaying = media.key === `audition:${friend.id}` && status.playing;
            return <ListRow key={friend.id}
              title={friend.name} role={`${friend.roleLabel} · ${friend.accent === 'UK' ? '英音' : '美音'}`} friend={friend}
              tag={friend.interactionMode === 'CASUAL' ? '日常' : '情景'}
              time={formatFriendCityTime(friend.city, now) ?? friend.city ?? undefined}
              subtitle={friend.bio ?? ''}
              rightSlot={<IconButton
                icon={auditionPlaying ? 'pause' : 'play'}
                active={auditionPlaying}
                size={28}
                label={`试听 ${friend.name} 声音`}
                onPress={() => playAudition(friend)}
              />}
              onPress={() => open('Chat', { id: friend.id, entry: '人脉' })} />;
          })}
        </View>;
      })}
      {filteredFriends.length === 0 && (
        <Label size={13} tone="muted" style={{ textAlign: 'center', marginTop: 32 }}>没有找到匹配的好友</Label>
      )}
    </ScrollView>
  </>;
}

export function Home({ navigation }: Props) {
  const { theme, progress, media, refreshHome, consumeMomentum, triggerProactivePulse } = useSession();
  const insets = useSafeAreaInsets();
  const tabBottomInset = Math.max(insets.bottom - 12, 0);
  const [tab, setTab] = useState<Tab>('chats');
  const [filter, setFilter] = useState<Circle | 'all'>('all');
  const [learningExpanded, setLearningExpanded] = useState(false);
  const labels = { chats: '对话', contacts: '人脉', me: '我的' };
  const icons: Record<Tab, IconName> = { chats: 'chat', contacts: 'contacts', me: 'person' };
  useAudioOnScreen();

  const activeChatCountRef = useRef(0);
  const firstSessionRepliedRef = useRef(false);
  activeChatCountRef.current = Object.keys(progress.chats).filter(
    id => id !== 'eva' && !progress.chats[id]?.archived,
  ).length;
  firstSessionRepliedRef.current =
    Boolean(progress.firstReviewedAt) ||
    Object.entries(progress.chats).some(([id, chat]) => id !== 'eva' && chat.rounds > 0);

  useFocusEffect(useCallback(() => {
    void refreshHome();
    const momentum = consumeMomentum();
    if (!momentum && !firstSessionRepliedRef.current) {
      return undefined;
    }
    const delay = momentum ? 4500 : activeChatCountRef.current <= 1 ? 9000 : 16000;
    const timer = setTimeout(() => {
      if (momentum) {
        void triggerProactivePulse(momentum);
      } else {
        void triggerProactivePulse({ trigger: 'HOME_PULSE' });
      }
    }, delay);
    return () => clearTimeout(timer);
  }, [refreshHome, consumeMomentum, triggerProactivePulse]));

  const unread = Object.values(progress.chats).filter(chat => chat.unread && !chat.archived).length;
  return <View style={{ flex: 1, backgroundColor: theme.bg }}>
    <View style={{ ...spread, height: 44, paddingHorizontal: 16, backgroundColor: theme.bg }}>
      <Label size={22} weight="700" style={{ letterSpacing: -0.5 }}>{tab === 'chats' ? '开聊口语' : labels[tab]}</Label>
      {tab === 'chats' && <Label size={12} tone="muted" lines={1}>像发消息一样练口语</Label>}
    </View>
    <View style={{ flex: 1 }}>
      {tab === 'chats' ? <MessageList open={navigation.navigate} learningExpanded={learningExpanded}
        toggleLearning={() => setLearningExpanded(expanded => !expanded)} /> : tab === 'contacts'
        ? <Contacts open={navigation.navigate} value={filter} onChange={setFilter} /> : <MeTab navigation={navigation} />}
    </View>
    <View style={{ backgroundColor: theme.bg, paddingBottom: tabBottomInset }}>
      <View style={{ ...row, height: 49 }}>
        {(Object.keys(labels) as Tab[]).map(id => <Tap key={id} label={labels[id]} selected={tab === id} onPress={() => { media.stop(); setTab(id); }}
          style={[grow, center, { height: '100%', paddingTop: 4, paddingBottom: 2, gap: 2 }]}>
          <View style={[center, { width: 26, height: 24 }]}>
            <Icon name={icons[id]} color={tab === id ? theme.text : theme.text3} size={22} />
            {id === 'chats' && unread > 0 && <View style={{ ...center, position: 'absolute', top: -3, right: -9, minWidth: 16, height: 16, paddingHorizontal: 4,
              borderRadius: 8, backgroundColor: theme.accent }}><Label size={10} weight="700" style={{ color: theme.accentText }}>{unread}</Label></View>}
          </View>
          <Label size={10} weight="600" tone={tab === id ? 'ink' : 'muted'}>{labels[id]}</Label>
          {tab === id ? <Dot size={3.5} /> : <View style={{ height: 3.5 }} />}
        </Tap>)}
      </View>
    </View>
  </View>;
}
