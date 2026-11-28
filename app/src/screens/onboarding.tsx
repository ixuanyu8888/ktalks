import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAudioPlayerStatus } from 'expo-audio';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, type ApiFriend, type ApiPersonaType } from '../api';
import { WatchAvatarCloud, type WatchFriendItem } from '../components/watchDial';
import { circles, type Circle } from '../content';
import { preparePermissions, useHoldRecorder } from '../media';
import type { Routes } from '../navigation';
import {
  CUSTOM_INTEREST_MAX_LENGTH, CUSTOM_INTEREST_PLACEHOLDER, FRIEND_NAME_LABEL,
  FRIEND_NAME_MAX_LENGTH, FRIEND_NAME_PLACEHOLDER, INTEREST_PRESETS, INTERESTS_LABEL,
  PRACTICE_DIRECTIONS, SPEAK_LEVEL_OPTIONS,
} from '../profileOptions';
import type { Profile } from '../progress';
import { ForceTheme, useSession } from '../session';
import {
  Avatar, BrandLogo, Button, Dot, grow, Icon, IconButton, Label, LevelBars,
  playChunk, row, spread, Tap, useAudioOnScreen, Wave,
} from '../ui';

const DARK = {
  bg: '#0D0D0F',
  cardTop: '#131316',
  cardMid: '#17171B',
  cardLit: '#19191D',
  cardElevated: '#1C1C20',
  bubbleOther: '#242426',
  bubbleSelf: '#2C2C30',
  sheet: '#161619',
  text: '#F5F5F7',
  text2: '#AEAEB2',
  text3: '#8E8E93',
  border: 'rgba(255,255,255,0.085)',
  borderStrong: 'rgba(255,255,255,0.14)',
  accent: '#9BF221',
  accentText: '#111111',
  accentTint: 'rgba(155,242,33,0.12)',
};

function HighlightSentence({
  text,
  phrase,
  color = DARK.text,
  size = 13.5,
}: {
  text: string;
  phrase: string;
  color?: string;
  size?: number;
}) {
  if (!phrase) return <Label size={size} style={{ color, lineHeight: size * 1.45 }}>{text}</Label>;
  const safe = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${safe})`, 'gi'));
  return (
    <Text style={{ color, fontSize: size, lineHeight: size * 1.48, fontWeight: '500' }}>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <Text
            key={idx}
            style={{
              backgroundColor: DARK.accent,
              color: DARK.accentText,
              fontWeight: '700',
            }}>
            {' '}{part}{' '}
          </Text>
        ) : (
          part
        ),
      )}
    </Text>
  );
}

export function Onboarding(props: NativeStackScreenProps<Routes, 'Onboarding'>) {
  return (
    <ForceTheme mode="dark">
      <OnboardingContent {...props} />
    </ForceTheme>
  );
}

function OnboardingContent({ navigation }: NativeStackScreenProps<Routes, 'Onboarding'>) {
  const insets = useSafeAreaInsets();
  const {
    media, friends, friendsById, startersByCircle, chunksByForm, serverUser,
    refreshAll, applyOnboardingResult, announce,
  } = useSession();

  const profileInputStyle = {
    height: 38,
    paddingHorizontal: 11,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: DARK.borderStrong,
    backgroundColor: DARK.bg,
    color: DARK.text,
    fontSize: 13,
  };

  const [step, setStep] = useState(1); // 1..7
  const [selectedFriendId, setSelectedFriendId] = useState('');
  const [watchFilter, setWatchFilter] = useState<Circle | 'all'>('all');
  const [sandboxMastered, setSandboxMastered] = useState(false);
  const [sandboxInputMode, setSandboxInputMode] = useState<'VOICE' | 'TEXT'>('VOICE');
  const [sandboxSpokenText, setSandboxSpokenText] = useState<string | null>(null);
  const [sandboxSpokenUri, setSandboxSpokenUri] = useState<string | null>(null);
  const [sandboxSpokenSec, setSandboxSpokenSec] = useState<number>(4);
  const [level, setLevel] = useState<Profile['level']>('stuck');
  const [englishNameInput, setEnglishNameInput] = useState('');
  const [personaTypeChoice, setPersonaTypeChoice] = useState<ApiPersonaType | null>(null);
  const [selectedInterests, setSelectedInterests] = useState<string[]>([]);
  const [customInterestInput, setCustomInterestInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [reloadingFriends, setReloadingFriends] = useState(false);

  useAudioOnScreen();
  const status = useAudioPlayerStatus(media.player);

  async function retryLoadFriends() {
    if (reloadingFriends) return;
    setReloadingFriends(true);
    try {
      await refreshAll();
    } catch {
      announce('连接本地服务失败，请检查后端是否已启动');
    } finally {
      setReloadingFriends(false);
    }
  }

  // Build spiral watch roster from online friends, placing circle starters at the center ring
  const watchRoster = useMemo(() => {
    const social = friends.filter((f) => f.circle === 'SOCIAL');
    const trade = friends.filter((f) => f.circle === 'TRADE');
    const life = friends.filter((f) => f.circle === 'LIFE');
    const ordered: ApiFriend[] = [];
    const seen = new Set<string>();
    const pushIf = (f?: ApiFriend) => {
      if (!f || seen.has(f.id)) return;
      seen.add(f.id);
      ordered.push(f);
    };
    const starterSocial = startersByCircle.SOCIAL?.friendId;
    const starterTrade = startersByCircle.TRADE?.friendId;
    const starterLife = startersByCircle.LIFE?.friendId;
    pushIf(starterSocial ? friends.find((f) => f.id === starterSocial) : social[0]);
    pushIf(starterTrade ? friends.find((f) => f.id === starterTrade) : trade[0]);
    pushIf(starterLife ? friends.find((f) => f.id === starterLife) : life[0]);
    const maxLen = Math.max(social.length, trade.length, life.length);
    for (let i = 0; i < maxLen; i += 1) {
      pushIf(social[i]);
      pushIf(life[i]);
      pushIf(trade[i]);
    }
    for (const f of friends) pushIf(f);

    return ordered.map<WatchFriendItem>((f) => ({
      id: f.id,
      name: f.name,
      initial: f.initial,
      roleLabel: f.roleLabel,
      accentLabel: f.accent === 'UK' ? '英音' : '美音',
    }));
  }, [friends, startersByCircle]);

  useEffect(() => {
    if (!watchRoster.length) return;
    if (!selectedFriendId || !friendsById[selectedFriendId]) {
      setSelectedFriendId(watchRoster[0].id);
    }
  }, [friendsById, selectedFriendId, watchRoster]);

  const person = (selectedFriendId ? friendsById[selectedFriendId] : undefined) ?? friends[0];
  const activeFriendId = person?.id ?? '';
  const effectiveCircle: Circle = (person?.circle ?? 'SOCIAL') as Circle;
  const circleMeta = circles.find((c) => c.id === effectiveCircle) ?? circles[0];
  const friendCountLabel = friends.length > 0 ? `${friends.length} 位` : '多位';
  const circleStarter = startersByCircle[effectiveCircle];

  const friendName = person?.name ?? '';
  const friendInitial = person?.initial ?? '';
  const roleLabel = person?.roleLabel ?? '';
  const accentLabel = person?.accent === 'UK' ? '英音' : '美音';
  const cityLabel = person?.city ?? '';
  const friendBio = person?.bio ?? '';
  const openerEn = person?.openerEn ?? '';
  const openerZh = person?.openerZh ?? '';
  const openerSec = person?.openerSec ?? 5;

  const opt2 =
    person?.starterOptions?.find((o) => o.level === 2 && (o.chunk || o.en)) ??
    person?.starterOptions?.find((o) => o.chunk || o.en);
  const chunkPhrase = opt2?.chunk ?? circleStarter?.chunk.canonicalForm ?? '';
  const chunkMeta = chunkPhrase ? chunksByForm[chunkPhrase.toLowerCase()] : undefined;
  const chunkZh = chunkMeta?.zh ?? circleStarter?.chunk.zh ?? '';
  const replyEn = opt2?.en ?? circleStarter?.chunk.exampleEn ?? '';
  const replyZh = opt2?.zh ?? circleStarter?.chunk.exampleZh ?? '';

  const levelMeta = SPEAK_LEVEL_OPTIONS.find((l) => l.id === level) ?? SPEAK_LEVEL_OPTIONS[1];

  const playingChunk = status.playing && media.key === 'chunk:' + chunkPhrase;
  const playingFriendPreview = status.playing && media.key === 'ob-friend';
  const playingSpotFriend = status.playing && media.key === 'ob-spot-friend';
  const playingSpotUser = status.playing && media.key === 'ob-spot-user';

  const sandboxRecorder = useHoldRecorder(async (data) => {
    let spoken = (data.transcript ?? '').trim();
    if (!spoken && data.audioBase64) {
      const asr = await api.transcribeAudio({
        audioBase64: data.audioBase64,
        format: 'm4a',
        friendId: activeFriendId || undefined,
      }).catch(() => null);
      spoken = asr?.text?.trim() ?? '';
    }
    setSandboxMastered(true);
    setSandboxInputMode('VOICE');
    setSandboxSpokenText(spoken || replyEn);
    setSandboxSpokenUri(data.uri);
    setSandboxSpokenSec(data.seconds);
    media.playSpeech('ob-spot-user', {
      text: spoken || replyEn,
      localUri: data.uri,
      rate: 1,
      toggle: false,
    });
    announce('太棒了！第一句英语开口成功');
    setStep(6);
  }, (reason) => {
    if (reason === 'denied') announce('未开启麦克风，点上方卡片也可体验发送');
    else if (reason === 'short') announce('按住说完这句，再松开试试');
    else announce('录音暂不可用，点上方卡片直接发送');
  }, media.stop, true);

  function jumpToStep(next: number) {
    media.stop();
    setStep(next);
  }

  function selectCircleAnchor(c: Circle | 'all') {
    setWatchFilter(c);
    if (c === 'all') return;
    const anchor =
      startersByCircle[c]?.friendId ??
      friends.find((f) => f.circle === c)?.id;
    if (anchor) setSelectedFriendId(anchor);
  }

  const inferredPersonaType: ApiPersonaType =
    effectiveCircle === 'SOCIAL'
      ? 'DAILY_DOMESTIC'
      : effectiveCircle === 'TRADE' && person?.interactionMode === 'CASUAL'
        ? 'GENERAL_WORK'
        : effectiveCircle === 'LIFE'
          ? 'ABROAD_PREP'
          : 'TRADE_GLOBAL';
  const resolvedPersonaType: ApiPersonaType = personaTypeChoice ?? inferredPersonaType;
  const resolvedFocusCircle = PRACTICE_DIRECTIONS.find(({ id }) => id === resolvedPersonaType)?.circle ?? effectiveCircle;
  const allInterestsSelected = selectedInterests.length === INTEREST_PRESETS.length;

  function toggleQuickInterest(tag: string) {
    setSelectedInterests((prev) =>
      prev.includes(tag)
        ? prev.filter((item) => item !== tag)
        : [...prev, tag],
    );
  }

  async function start(destination: 'chat' | 'home') {
    if (busy) return;
    const cleanName = englishNameInput.trim();
    const customInterest = customInterestInput.trim();
    const interests = [...new Set([...selectedInterests, customInterest].filter(Boolean))];
    if (!cleanName || interests.length === 0) {
      announce(!cleanName ? `请填写${FRIEND_NAME_LABEL}` : '请至少选一个日常兴趣，或填写自定义兴趣');
      return;
    }
    setBusy(true);
    media.stop();
    try {
      const granted = await preparePermissions().catch(() => false);
      const res = await api.submitOnboarding({
        focusCircle: resolvedFocusCircle,
        speakLevel: levelMeta.apiValue,
        personaType: resolvedPersonaType,
        englishName: cleanName,
        interests,
        customInterest: INTEREST_PRESETS.includes(customInterest) ? '' : customInterest,
        micPermissionAsked: true,
        micPermissionGranted: granted,
        sandboxMastered,
        sandboxInputMode,
        ...(activeFriendId ? { starterFriendId: activeFriendId } : {}),
      });
      applyOnboardingResult(res);
      if (destination === 'home') {
        navigation.reset({ index: 0, routes: [{ name: 'Home' }] });
      } else {
        navigation.reset({
          index: 1,
          routes: [{ name: 'Home' }, { name: 'Chat', params: { id: res.starter.friendId } }],
        });
      }
    } catch {
      setBusy(false);
      announce('连接本地服务失败，请检查后端是否已启动');
    }
  }

  // Steps 4–6: Interactive Spotlight Sandbox inside Authentic Dark Chat Room
  if (step >= 4 && step <= 6 && person) {
    const spotPhase = step === 4 ? 1 : step === 5 ? 2 : 3;
    const subExpanded = spotPhase >= 2;
    const showDrawer = spotPhase === 2;
    const sent = spotPhase === 3;
    const badgeLabel =
      spotPhase === 1
        ? '实战提示 1/2'
        : spotPhase === 2
          ? '实战提示 2/2'
          : sandboxInputMode === 'VOICE'
            ? '语音掌握 +1'
            : '已热身 +1';

    return (
      <View style={{ flex: 1, backgroundColor: DARK.bg, paddingBottom: insets.bottom }}>
        {/* Chat Header */}
        <View
          style={{
            ...spread,
            height: 52,
            paddingHorizontal: 14,
            borderBottomWidth: 1,
            borderBottomColor: DARK.border,
          }}>
          <Tap
            onPress={() => jumpToStep(spotPhase === 1 ? 3 : spotPhase === 2 ? 4 : 5)}
            style={{ ...row, gap: 3, minHeight: 40 }}>
            <Icon name="back" size={18} color={DARK.text2} />
            <Label size={13.5} weight="500" style={{ color: DARK.text2 }}>返回</Label>
          </Tap>

          <View style={{ ...row, gap: 8, maxWidth: '50%' }}>
            <Avatar avatarId={activeFriendId} initial={friendInitial} size={32} />
            <View style={{ flexShrink: 1 }}>
              <Label size={14} weight="700" lines={1} style={{ color: DARK.text }}>{friendName}</Label>
              <Label size={10.5} lines={1} style={{ color: DARK.text3 }}>
                {roleLabel}{cityLabel ? ` · ${cityLabel}` : ''}
              </Label>
            </View>
          </View>

          <View style={{ ...row, gap: 6, zIndex: 30 }}>
            <View
              style={{
                ...row,
                gap: 5,
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 999,
                backgroundColor: sent ? DARK.accent : 'rgba(255,255,255,0.10)',
                borderWidth: sent ? 0 : 1,
                borderColor: 'rgba(255,255,255,0.14)',
              }}>
              {!sent && <Dot size={6} />}
              <Label size={10.5} weight="700" style={{ color: sent ? DARK.accentText : DARK.text }}>
                {badgeLabel}
              </Label>
            </View>
            <Tap onPress={() => jumpToStep(7)} style={{ paddingHorizontal: 4, paddingVertical: 4 }}>
              <Label size={11.5} style={{ color: sent ? DARK.text3 : 'rgba(255,255,255,0.68)' }}>跳过</Label>
            </Tap>
          </View>
        </View>

        {/* Dim Backdrop for Spotlight */}
        {!sent && (
          <View
            pointerEvents="box-none"
            style={{
              position: 'absolute',
              top: 52,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: 'rgba(0,0,0,0.74)',
              zIndex: 10,
            }}
          />
        )}

        {/* Chat Body */}
        <ScrollView
          style={{ flex: 1, zIndex: spotPhase === 1 ? 20 : 1 }}
          contentContainerStyle={{ padding: 14, gap: 14 }}
          showsVerticalScrollIndicator={false}>
          {sent && (
            <View
              style={{
                ...row,
                gap: 8,
                padding: 11,
                borderRadius: 16,
                backgroundColor: DARK.bubbleOther,
                borderWidth: 1,
                borderColor: 'rgba(155,242,33,0.42)',
              }}>
              <Avatar initial="E" eva size={26} />
              <Label size={12} weight="600" lines={1} style={{ flex: 1, color: DARK.text }}>
                Eva：很地道！已帮你把 <Text style={{ backgroundColor: DARK.accent, color: DARK.accentText, fontWeight: '700' }}> {chunkPhrase} </Text> {sandboxInputMode === 'VOICE' ? '记入开口掌握' : '记入热身储备'}
              </Label>
            </View>
          )}

          {/* Friend Voice Bubble */}
          <View style={{ ...row, alignItems: 'flex-start', gap: 9 }}>
            <Avatar avatarId={activeFriendId} initial={friendInitial} size={34} />
            <View style={{ maxWidth: '80%', gap: 7, flexShrink: 1 }}>
              <View
                style={{
                  paddingVertical: 11,
                  paddingHorizontal: 13,
                  borderRadius: 16,
                  borderTopLeftRadius: 4,
                  backgroundColor: DARK.bubbleOther,
                  gap: 9,
                }}>
                <View style={[spread, { minWidth: 160, gap: 10 }]}>
                  <IconButton
                    icon={playingSpotFriend ? 'pause' : 'play'}
                    mode="inverse"
                    active={playingSpotFriend}
                    size={28}
                    label="播放好友语音"
                    onPress={() =>
                      media.playSpeech('ob-spot-friend', {
                        text: openerEn,
                        audioUrl: person.openerAudioUrl,
                        person,
                        rate: spotPhase >= 2 ? 0.85 : 1,
                      })
                    }
                  />
                  <Wave playing={playingSpotFriend} />
                  <Label size={11} style={{ color: DARK.text3 }}>{openerSec}″</Label>
                </View>

                {subExpanded && (
                  <View style={{ borderTopWidth: 1, borderTopColor: DARK.borderStrong, paddingTop: 8, gap: 4 }}>
                    <Label size={13.5} style={{ color: DARK.text, lineHeight: 20 }}>{openerEn}</Label>
                    <Label size={12} style={{ color: DARK.text2, lineHeight: 18 }}>{openerZh}</Label>
                  </View>
                )}
              </View>

              <View style={{ ...row, gap: 8 }}>
                <Tap
                  onPress={() => {
                    if (spotPhase === 1) {
                      media.playSpeech('ob-spot-friend', {
                        text: openerEn,
                        audioUrl: person.openerAudioUrl,
                        person,
                        rate: 0.85,
                        toggle: false,
                      });
                      announce('已展开双语字幕 · 0.85x 慢速重播');
                      setStep(5);
                    }
                  }}
                  style={{
                    paddingHorizontal: 12,
                    height: 28,
                    borderRadius: 999,
                    justifyContent: 'center',
                    backgroundColor: spotPhase === 1 ? DARK.accent : DARK.bubbleOther,
                    borderWidth: 1,
                    borderColor: spotPhase === 1 ? DARK.accent : DARK.borderStrong,
                  }}>
                  <Label size={11.5} weight="700" style={{ color: spotPhase === 1 ? DARK.accentText : DARK.text }}>
                    {subExpanded ? '已展开双语' : '听不懂'}
                  </Label>
                </Tap>
                {spotPhase === 1 && (
                  <Label size={11} weight="700" style={{ color: DARK.accent }}>← 点这里</Label>
                )}
              </View>

              {spotPhase === 1 && (
                <View
                  style={{
                    marginTop: 4,
                    padding: 12,
                    borderRadius: 16,
                    backgroundColor: '#1E1E22',
                    borderWidth: 1,
                    borderColor: DARK.borderStrong,
                    gap: 4,
                  }}>
                  <Label size={10.5} weight="700" style={{ color: DARK.accent }}>实战提示 1 / 2</Label>
                  <Label size={12.5} style={{ color: DARK.text, lineHeight: 18 }}>
                    听不清没关系——点「听不懂」，立刻展开双语字幕并慢速重播。
                  </Label>
                </View>
              )}
            </View>
          </View>

          {sent && (
            <View style={{ ...row, alignItems: 'flex-start', flexDirection: 'row-reverse', gap: 9 }}>
              <Avatar initial={serverUser?.avatarInitial ?? '我'} size={34} />
              <View style={{ maxWidth: '82%', alignItems: 'flex-end', gap: 6, flexShrink: 1 }}>
                <View
                  style={{
                    paddingVertical: 11,
                    paddingHorizontal: 13,
                    borderRadius: 16,
                    borderTopRightRadius: 4,
                    backgroundColor: DARK.bubbleSelf,
                    gap: 9,
                  }}>
                  <View style={[spread, { minWidth: 152, gap: 10 }]}>
                    <IconButton
                      icon={playingSpotUser ? 'pause' : 'play'}
                      mode="inverse"
                      active={playingSpotUser}
                      size={28}
                      label="回听你的语音"
                      onPress={() => media.playSpeech('ob-spot-user', {
                        text: sandboxSpokenText ?? replyEn,
                        localUri: sandboxSpokenUri,
                        rate: 1,
                      })}
                    />
                    <Wave playing={playingSpotUser} />
                    <Label size={11} style={{ color: DARK.text2 }}>{sandboxSpokenSec}″</Label>
                  </View>
                  <View style={{ borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.18)', paddingTop: 8 }}>
                    <HighlightSentence text={sandboxSpokenText ?? replyEn} phrase={chunkPhrase} />
                  </View>
                </View>
                <View style={{ ...row, gap: 6 }}>
                  <Dot size={7} />
                  <Label size={11.5} weight="600" style={{ color: DARK.text }}>
                    {sandboxInputMode === 'VOICE' ? '语音掌握 +1 · 48h 后换好友复考' : '已热身 +1 · 正式进聊天再亲口说一遍'}
                  </Label>
                </View>
              </View>
            </View>
          )}
        </ScrollView>

        {/* Bottom Drawer / Summary Sheet */}
        {sent ? (
          <View
            style={{
              backgroundColor: DARK.sheet,
              borderTopWidth: 1,
              borderTopColor: 'rgba(255,255,255,0.10)',
              paddingHorizontal: 16,
              paddingTop: 14,
              paddingBottom: 16,
              gap: 12,
            }}>
            <View style={{ gap: 4 }}>
              <Label size={15.5} weight="800" style={{ color: DARK.text, lineHeight: 22 }}>
                15 秒，记住一句真能说出口的英语
              </Label>
              <Label size={11.5} style={{ color: DARK.text2 }}>
                {sandboxInputMode === 'VOICE'
                  ? '已存入「生词笔记」并安排 48h 复考，最后 1 步配好开口难度'
                  : '已记入「生词笔记」热身中，进聊天亲口说出即可点亮荧光绿'}
              </Label>
            </View>
            <Button text="配好开口难度，正式开始" onPress={() => jumpToStep(7)} />
          </View>
        ) : (
          <View
            style={{
              zIndex: showDrawer ? 20 : 1,
              paddingHorizontal: 12,
              paddingTop: 10,
              paddingBottom: 12,
              borderTopWidth: 1,
              borderTopColor: DARK.border,
              backgroundColor: DARK.bg,
              gap: 9,
            }}>
            {showDrawer && (
              <View
                style={{
                  borderRadius: 16,
                  padding: 11,
                  backgroundColor: DARK.cardElevated,
                  borderWidth: 1,
                  borderColor: DARK.borderStrong,
                  gap: 9,
                }}>
                <View style={spread}>
                  <Label size={11} weight="700" style={{ color: DARK.text }}>
                    实战提示 2 / 2 · 用刚学的地道表达回复
                  </Label>
                  <View
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 2,
                      borderRadius: 999,
                      backgroundColor: DARK.accentTint,
                    }}>
                    <Label size={10.5} weight="600" style={{ color: DARK.accent }}>{chunkPhrase}</Label>
                  </View>
                </View>

                <Tap
                  onPress={() => {
                    setSandboxMastered(true);
                    setSandboxInputMode('TEXT');
                    setSandboxSpokenText(replyEn);
                    setSandboxSpokenUri(null);
                    setSandboxSpokenSec(4);
                    media.playSpeech('ob-spot-user', { text: replyEn, rate: 1, toggle: false });
                    announce('已热身 +1 · 正式进聊天再亲口说一遍');
                    setStep(6);
                  }}
                  style={{
                    padding: 11,
                    borderRadius: 12,
                    backgroundColor: DARK.bg,
                    borderWidth: 1.5,
                    borderColor: DARK.accent,
                    gap: 6,
                  }}>
                  <View style={spread}>
                    <Label size={10.5} weight="700" style={{ color: DARK.text2 }}>含目标表达 · 推荐</Label>
                    <View
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 3,
                        borderRadius: 999,
                        backgroundColor: DARK.accent,
                      }}>
                      <Label size={11} weight="800" style={{ color: DARK.accentText }}>发送回复</Label>
                    </View>
                  </View>
                  <HighlightSentence text={replyEn} phrase={chunkPhrase} size={13} />
                  <Label size={11} style={{ color: DARK.text2 }}>{replyZh}</Label>
                </Tap>
              </View>
            )}

            <View style={{ ...row, gap: 8 }}>
              <View
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 19,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: DARK.bubbleOther,
                  borderWidth: 1,
                  borderColor: DARK.borderStrong,
                  opacity: 0.45,
                }}>
                <Icon name="keyboard" size={17} color={DARK.text} />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="按住说英语"
                disabled={sandboxRecorder.busy}
                onPressIn={() => void sandboxRecorder.begin()}
                onPressOut={() => void sandboxRecorder.end()}
                style={{
                  ...grow,
                  ...row,
                  justifyContent: 'center',
                  gap: 6,
                  height: 40,
                  borderRadius: 20,
                  backgroundColor: sandboxRecorder.recording ? DARK.accentTint : DARK.bubbleOther,
                  borderWidth: 1,
                  borderColor: sandboxRecorder.recording ? DARK.accent : DARK.borderStrong,
                }}>
                <Icon name="mic" size={15} color={sandboxRecorder.recording ? DARK.accent : DARK.text} />
                <Label size={14} weight="600" style={{ color: sandboxRecorder.recording ? DARK.accent : DARK.text }}>
                  {sandboxRecorder.recording ? '松开发送' : sandboxRecorder.busy ? '识别中…' : '按住说英语（真麦试一句）'}
                </Label>
              </Pressable>
              <View
                style={{
                  height: 40,
                  paddingHorizontal: 13,
                  borderRadius: 20,
                  justifyContent: 'center',
                  backgroundColor: showDrawer ? DARK.accentTint : DARK.bubbleOther,
                  borderWidth: 1,
                  borderColor: showDrawer ? 'rgba(155,242,33,0.34)' : DARK.borderStrong,
                  opacity: 0.65,
                }}>
                <Label size={12.5} weight="700" style={{ color: showDrawer ? DARK.accent : DARK.text }}>
                  不会说
                </Label>
              </View>
            </View>
          </View>
        )}
      </View>
    );
  }

  // Step 2: Dedicated non-scrolling layout so the Apple Watch PanResponder never fights ScrollView!
  if (step === 2 || (step >= 3 && step <= 6 && !person)) {
    return (
      <View style={{ flex: 1, backgroundColor: DARK.bg, paddingBottom: insets.bottom }}>
        <View style={{ ...spread, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 6 }}>
          <Tap onPress={() => jumpToStep(1)} style={{ ...row, gap: 3, paddingVertical: 4 }}>
            <Icon name="back" size={15} color="rgba(255,255,255,0.52)" />
            <Label size={12} weight="500" style={{ color: 'rgba(255,255,255,0.52)' }}>返回</Label>
          </Tap>
          <View style={{ ...row, gap: 6 }}>
            <View style={{ height: 4, width: 6, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.22)' }} />
            <View style={{ height: 4, width: 16, borderRadius: 2, backgroundColor: DARK.accent }} />
          </View>
          <Tap onPress={() => jumpToStep(7)} style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
            <Label size={12} weight="500" style={{ color: 'rgba(255,255,255,0.46)' }}>跳过</Label>
          </Tap>
        </View>

        <View style={{ paddingHorizontal: 20, paddingTop: 8, alignItems: 'center', gap: 5 }}>
          <Label size={23} weight="800" style={{ color: DARK.text, letterSpacing: -0.5, textAlign: 'center' }}>
            挑一位海外好友，现在开聊
          </Label>
          <Label size={12} style={{ color: 'rgba(255,255,255,0.52)', textAlign: 'center' }}>
            滑动表盘逛 {friendCountLabel}美音 / 英音好友 · 停在中心即选中
          </Label>

          {/* Circle Quick Anchor Pills */}
          <View style={{ ...row, gap: 6, flexWrap: 'wrap', justifyContent: 'center', marginTop: 8 }}>
            {([
              { id: 'all', label: friends.length > 0 ? `全部 ${friends.length} 位` : '全部好友' },
              ...circles.map((c) => ({ id: c.id, label: c.filter })),
            ] as Array<{ id: Circle | 'all'; label: string }>).map((tab) => {
              const active = watchFilter === tab.id;
              return (
                <Tap
                  key={tab.id}
                  onPress={() => selectCircleAnchor(tab.id)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 999,
                    backgroundColor: active ? DARK.text : 'rgba(255,255,255,0.06)',
                    borderWidth: 1,
                    borderColor: active ? DARK.text : DARK.border,
                  }}>
                  <Label size={11} weight="600" style={{ color: active ? DARK.bg : DARK.text2 }}>
                    {tab.label}
                  </Label>
                </Tap>
              );
            })}
          </View>
        </View>

        {watchRoster.length > 0 && person ? (
          <>
            {/* Apple Watch Honeycomb Fish-Eye Dial */}
            <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 8 }}>
              <WatchAvatarCloud
                items={watchRoster}
                selectedId={activeFriendId}
                onSelect={(id) => {
                  setSelectedFriendId(id);
                  setSandboxMastered(false);
                }}
                onConfirm={() => jumpToStep(3)}
                height={324}
              />
            </View>

            {/* Bottom Selected Friend Card + CTA */}
            <View
              style={{
                marginHorizontal: 18,
                marginBottom: 16,
                padding: 14,
                borderRadius: 20,
                backgroundColor: DARK.cardLit,
                borderWidth: 1,
                borderColor: DARK.borderStrong,
                gap: 12,
              }}>
              <View style={{ ...row, gap: 12 }}>
                <Avatar avatarId={activeFriendId} initial={friendInitial} size={46} />
                <View style={[grow, { gap: 2 }]}>
                  <View style={{ ...row, gap: 6 }}>
                    <Label size={15.5} weight="700" style={{ color: DARK.text }}>{friendName}</Label>
                    <Label size={12} style={{ color: DARK.text2 }}>{roleLabel}</Label>
                    <View
                      style={{
                        paddingHorizontal: 6,
                        paddingVertical: 1.5,
                        borderRadius: 6,
                        backgroundColor: 'rgba(255,255,255,0.08)',
                      }}>
                      <Label size={10} weight="600" style={{ color: DARK.text2 }}>
                        {accentLabel}{cityLabel ? ` · ${cityLabel}` : ''}
                      </Label>
                    </View>
                  </View>
                  <Label size={12} lines={1} style={{ color: DARK.text2 }}>
                    {friendBio}
                  </Label>
                </View>
              </View>

              <Tap
                onPress={() => jumpToStep(3)}
                style={{
                  ...row,
                  justifyContent: 'center',
                  gap: 6,
                  height: 48,
                  borderRadius: 999,
                  backgroundColor: DARK.accent,
                }}>
                <Label size={15} weight="800" style={{ color: DARK.accentText }}>
                  找 {friendName} 试聊 1 句
                </Label>
                <Icon name="next" size={16} color={DARK.accentText} />
              </Tap>
            </View>
          </>
        ) : (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 28, gap: 14 }}>
            <Label size={15} weight="700" style={{ color: DARK.text, textAlign: 'center' }}>
              {reloadingFriends ? '正在连接服务器加载海外好友…' : '暂时连不上服务器，未获取到好友列表'}
            </Label>
            <Label size={12.5} style={{ color: DARK.text2, textAlign: 'center', lineHeight: 19 }}>
              请确认本地或测试环境后端已启动，再点下方按钮重新加载
            </Label>
            <Button
              text={reloadingFriends ? '加载中…' : '重新加载好友'}
              disabled={reloadingFriends}
              onPress={() => void retryLoadFriends()}
              style={{ minWidth: 168 }}
            />
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: DARK.bg, paddingBottom: insets.bottom }}>
      {/* Top Bars for Steps 1, 3, 7 */}
      {step === 1 && (
        <View style={{ ...spread, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 6 }}>
          <View style={{ ...row, gap: 6 }}>
            <View style={{ height: 4, width: 16, borderRadius: 2, backgroundColor: DARK.accent }} />
            <View style={{ height: 4, width: 6, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.22)' }} />
          </View>
          <Tap onPress={() => jumpToStep(7)} style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
            <Label size={12} weight="500" style={{ color: 'rgba(255,255,255,0.46)' }}>跳过</Label>
          </Tap>
        </View>
      )}

      {step === 3 && (
        <View style={{ ...spread, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 6 }}>
          <View style={{ ...row, gap: 8 }}>
            <BrandLogo size={26} />
            <View
              style={{
                ...row,
                gap: 6,
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 999,
                backgroundColor: 'rgba(255,255,255,0.06)',
                borderWidth: 1,
                borderColor: DARK.border,
              }}>
              <Dot size={6} />
              <Label size={11} weight="500" style={{ color: 'rgba(255,255,255,0.82)' }}>
                {friendName} · 15 秒实练
              </Label>
            </View>
          </View>
          <View style={{ ...row, gap: 12 }}>
            <Tap onPress={() => jumpToStep(2)}>
              <Label size={11.5} style={{ color: 'rgba(255,255,255,0.56)' }}>换好友</Label>
            </Tap>
            <Tap onPress={() => jumpToStep(7)}>
              <Label size={11.5} style={{ color: 'rgba(255,255,255,0.44)' }}>跳过</Label>
            </Tap>
          </View>
        </View>
      )}

      {step === 7 && (
        <View style={{ ...spread, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 6 }}>
          <View
            style={{
              ...row,
              gap: 6,
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: 999,
              backgroundColor: 'rgba(255,255,255,0.06)',
              borderWidth: 1,
              borderColor: DARK.border,
            }}>
            <Dot size={6} />
            <Label size={11.5} weight="500" style={{ color: 'rgba(255,255,255,0.82)' }}>
              {circleMeta.filter}{friendName ? ` · ${friendName} ${accentLabel}` : ''}
            </Label>
          </View>
          <Tap onPress={() => jumpToStep(2)} disabled={busy}>
            <Label size={12} style={{ color: 'rgba(255,255,255,0.52)' }}>换好友</Label>
          </Tap>
        </View>
      )}

      {/* Main Content */}
      <ScrollView
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: 20,
          paddingTop: step === 1 ? 24 : 10,
          paddingBottom: 22,
          ...(step === 1 ? { justifyContent: 'space-between' } : {}),
        }}
        showsVerticalScrollIndicator={false}>
        {/* Step 1: 3-Zone Editorial iOS Splash */}
        {step === 1 && (
          <>
            {/* Top Hero Zone */}
            <View style={{ alignItems: 'center' }}>
              <View style={{ ...row, gap: 16 }}>
                <BrandLogo size={76} />
                <View style={{ width: 164, justifyContent: 'center' }}>
                  <View style={spread} accessibilityLabel="开聊口语">
                    {['开', '聊', '口', '语'].map((ch, idx) => (
                      <Label key={idx} size={38} weight="800" style={{ color: DARK.text, lineHeight: 42 }}>
                        {ch}
                      </Label>
                    ))}
                  </View>
                  <View style={[spread, { marginTop: 6 }]} accessibilityLabel="实战型英语口语学习">
                    {['实', '战', '型', '英', '语', '口', '语', '学', '习'].map((ch, idx) => (
                      <Label key={idx} size={15.5} weight="600" style={{ color: 'rgba(255,255,255,0.68)', lineHeight: 20 }}>
                        {ch}
                      </Label>
                    ))}
                  </View>
                </View>
              </View>

              <View style={{ alignItems: 'center', marginTop: 26, gap: 6 }}>
                <Text
                  style={{
                    color: DARK.text,
                    fontSize: 24,
                    lineHeight: 33,
                    fontWeight: '800',
                    letterSpacing: -0.6,
                    textAlign: 'center',
                  }}>
                  英语不是背出来的，{'\n'}是<Text style={{ color: DARK.accent }}>聊</Text>出来的。
                </Text>
                <Label size={13} style={{ color: 'rgba(255,255,255,0.52)', textAlign: 'center' }}>
                  告别哑巴英语，从第一句真实对话开始
                </Label>
              </View>
            </View>

            {/* Middle Proof Zone */}
            <View
              style={{
                marginTop: 26,
                borderRadius: 22,
                overflow: 'hidden',
                borderWidth: 1,
                borderColor: DARK.border,
              }}>
              <View
                style={{
                  backgroundColor: DARK.cardTop,
                  paddingHorizontal: 16,
                  paddingVertical: 13,
                  borderBottomWidth: 1,
                  borderBottomColor: 'rgba(255,255,255,0.07)',
                  gap: 7,
                }}>
                <Label size={11} weight="600" style={{ color: '#7C7C82' }}>
                  传统刷词 · 越背越沉默
                </Label>
                <View style={{ gap: 6 }}>
                  <View style={{ ...row, gap: 8 }}>
                    <Icon name="close" size={12} color="#636368" />
                    <Label size={12.5} style={{ color: 'rgba(255,255,255,0.54)' }}>
                      孤立背词跟读，一开口大脑还是空白
                    </Label>
                  </View>
                  <View style={{ ...row, gap: 8 }}>
                    <Icon name="close" size={12} color="#636368" />
                    <Label size={12.5} style={{ color: 'rgba(255,255,255,0.54)' }}>
                      缺乏真实对象，背完三天全忘光
                    </Label>
                  </View>
                </View>
              </View>

              <View
                style={{
                  backgroundColor: DARK.cardLit,
                  padding: 16,
                  gap: 13,
                }}>
                <View style={spread}>
                  <Label size={13} weight="700" style={{ color: DARK.text }}>开聊口语 · 用聊代背</Label>
                  <View
                    style={{
                      paddingHorizontal: 9,
                      paddingVertical: 3,
                      borderRadius: 999,
                      backgroundColor: DARK.accentTint,
                    }}>
                    <Label size={11} weight="600" style={{ color: DARK.accent }}>告别哑巴英语</Label>
                  </View>
                </View>

                <View style={{ gap: 11 }}>
                  {[
                    { icon: 'words' as const, title: '学完就能说', desc: '每日 5 分钟高频词块，只攒地道活表达' },
                    { icon: 'chat' as const, title: '真语境开聊', desc: `${friendCountLabel}美英海外好友主动来信，当场开口` },
                    { icon: 'mic' as const, title: '越聊越地道', desc: 'Eva 即时润色直译，48h 换人复考到脱口' },
                  ].map((feat) => (
                    <View key={feat.title} style={{ ...row, alignItems: 'flex-start', gap: 12 }}>
                      <View
                        style={{
                          width: 32,
                          height: 32,
                          borderRadius: 10,
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor: 'rgba(255,255,255,0.06)',
                          borderWidth: 1,
                          borderColor: 'rgba(255,255,255,0.07)',
                          marginTop: 1,
                        }}>
                        <Icon name={feat.icon} size={15} color="#E5E5EA" />
                      </View>
                      <View style={grow}>
                        <Label size={13.5} weight="700" style={{ color: DARK.text }}>{feat.title}</Label>
                        <Label size={12} style={{ color: DARK.text2, marginTop: 2 }}>{feat.desc}</Label>
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            </View>

            {/* Anchored Bottom Thumb Zone */}
            <View style={{ paddingTop: 22, paddingBottom: 6, gap: 10 }}>
              <Tap
                onPress={() => jumpToStep(2)}
                style={{
                  ...row,
                  justifyContent: 'center',
                  gap: 6,
                  height: 52,
                  borderRadius: 999,
                  backgroundColor: DARK.accent,
                }}>
                <Label size={15.5} weight="800" style={{ color: DARK.accentText }}>
                  试一句，15 秒感受不同
                </Label>
                <Icon name="next" size={16} color={DARK.accentText} />
              </Tap>
              <Label size={11.5} style={{ color: 'rgba(255,255,255,0.38)', textAlign: 'center' }}>
                {friendCountLabel}美音 / 英音好友在线 · 选一位马上开聊
              </Label>
            </View>
          </>
        )}

        {/* Step 3 (Former 4 / 7): Eva Upgrade + Chosen Friend Voice Drop */}
        {step === 3 && person && (
          <View style={{ flex: 1, justifyContent: 'space-between', gap: 14, paddingTop: 6 }}>
            <View style={{ gap: 12 }}>
              {/* Eva Card */}
              <View
                style={{
                  borderRadius: 18,
                  padding: 14,
                  backgroundColor: '#18181C',
                  borderWidth: 1,
                  borderColor: DARK.border,
                  gap: 10,
                }}>
                <View style={spread}>
                  <View style={{ ...row, gap: 8 }}>
                    <Avatar initial="E" eva size={26} />
                    <Label size={12} weight="700" style={{ color: DARK.text }}>Eva · 专属英语老师</Label>
                  </View>
                  <View
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 2,
                      borderRadius: 999,
                      backgroundColor: 'rgba(255,255,255,0.07)',
                    }}>
                    <Label size={10.5} weight="600" style={{ color: DARK.text2 }}>
                      这句马上用得上
                    </Label>
                  </View>
                </View>

                <Tap
                  onPress={() => { if (chunkPhrase) playChunk(media, chunkPhrase, 0.9, chunkMeta?.audioUrl); }}
                  style={{
                    ...spread,
                    gap: 10,
                    padding: 11,
                    borderRadius: 12,
                    backgroundColor: 'rgba(155,242,33,0.10)',
                    borderWidth: 1,
                    borderColor: 'rgba(155,242,33,0.32)',
                  }}>
                  <View style={{ ...row, gap: 10, ...grow }}>
                    <View
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 14,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: DARK.accent,
                      }}>
                      <Icon name={playingChunk ? 'pause' : 'play'} size={11} color={DARK.accentText} />
                    </View>
                    <View style={grow}>
                      <Label size={14.5} weight="800" lines={1} style={{ color: DARK.text }}>
                        {chunkPhrase}{chunkZh ? <Text style={{ color: DARK.accent, fontWeight: '500', fontSize: 11.5 }}>（{chunkZh}）</Text> : null}
                      </Label>
                      <Label size={11} lines={1} style={{ color: '#C7C7CC' }}>
                        等会儿回 {friendName} 时直接用上这句，地道又自然
                      </Label>
                    </View>
                  </View>
                  <Wave playing={playingChunk} />
                </Tap>
              </View>

              {/* Incoming Friend Voice Notification Card */}
              <View
                style={{
                  borderRadius: 18,
                  padding: 14,
                  backgroundColor: DARK.bubbleOther,
                  borderWidth: 1,
                  borderColor: 'rgba(255,255,255,0.11)',
                  gap: 10,
                }}>
                <View style={spread}>
                  <View style={{ ...row, gap: 10, ...grow }}>
                    <Avatar avatarId={activeFriendId} initial={friendInitial} size={32} />
                    <View style={grow}>
                      <Label size={12.5} weight="700" lines={1} style={{ color: DARK.text }}>
                        {friendName} · {roleLabel}
                      </Label>
                      <View style={{ ...row, gap: 6, marginTop: 1 }}>
                        <Dot size={6} />
                        <Label size={10.5} style={{ color: DARK.text2 }}>
                          {cityLabel ? `${cityLabel} · ` : ''}刚发来语音
                        </Label>
                      </View>
                    </View>
                  </View>
                  <View
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 3,
                      borderRadius: 999,
                      backgroundColor: 'rgba(255,255,255,0.08)',
                    }}>
                    <Label size={10.5} weight="600" style={{ color: DARK.text }}>{circleMeta.filter}</Label>
                  </View>
                </View>

                <Tap
                  onPress={() => media.playSpeech('ob-friend', {
                    text: openerEn,
                    audioUrl: person.openerAudioUrl,
                    person,
                    rate: 1,
                  })}
                  style={{
                    ...row,
                    gap: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    borderRadius: 12,
                    backgroundColor: DARK.sheet,
                    borderWidth: 1,
                    borderColor: DARK.border,
                  }}>
                  <View
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 12,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: DARK.text,
                    }}>
                    <Icon name={playingFriendPreview ? 'pause' : 'play'} size={10} color={DARK.bg} />
                  </View>
                  <Wave playing={playingFriendPreview} />
                  <Label size={11} style={{ color: DARK.text2, marginLeft: 'auto' }}>{openerSec}″</Label>
                </Tap>

                <Label size={12} lines={2} style={{ color: 'rgba(245,245,247,0.88)' }}>{openerEn}</Label>
              </View>
            </View>

            <Button
              text={`接住 ${friendName} 的语音，用这句回复`}
              onPress={() => jumpToStep(4)}
            />
          </View>
        )}

        {/* Step 7: Dark Speak Level Configurator */}
        {step === 7 && (
          <View style={{ flex: 1, justifyContent: 'space-between', gap: 14, paddingTop: 6 }}>
            <View style={{ gap: 14 }}>
              <View style={{ gap: 4 }}>
                <Label size={11.5} weight="600" style={{ color: 'rgba(255,255,255,0.48)' }}>
                  最后 1 步 · 定制专属节奏
                </Label>
                <Label size={23} weight="800" style={{ color: DARK.text, lineHeight: 29, letterSpacing: -0.6 }}>
                  你现在的英语开口状态？
                </Label>
                <Label size={12} style={{ color: 'rgba(255,255,255,0.5)' }}>
                  无定级考试，随时可在「我的」里调整
                </Label>
              </View>

              <View style={{ gap: 10 }}>
                {SPEAK_LEVEL_OPTIONS.map((lvl) => {
                  const selected = level === lvl.id;
                  return (
                    <Tap
                      key={lvl.id}
                      onPress={() => setLevel(lvl.id)}
                      style={{
                        ...row,
                        alignItems: 'flex-start',
                        gap: 12,
                        padding: 14,
                        borderRadius: 16,
                        backgroundColor: selected ? 'rgba(155,242,33,0.065)' : DARK.cardMid,
                        borderWidth: 1.5,
                        borderColor: selected ? DARK.accent : DARK.border,
                      }}>
                      <View
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 11,
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor: selected ? DARK.accent : 'rgba(255,255,255,0.07)',
                          marginTop: 2,
                        }}>
                        <LevelBars
                          barsLit={lvl.bars}
                          activeColor={selected ? DARK.accentText : 'rgba(255,255,255,0.82)'}
                          mutedColor={selected ? 'rgba(17,17,17,0.22)' : 'rgba(255,255,255,0.2)'}
                        />
                      </View>

                      <View style={[grow, { gap: 5 }]}>
                        <View style={{ ...row, gap: 6, flexWrap: 'wrap' }}>
                          <Label size={14.5} weight="700" style={{ color: DARK.text }}>{lvl.title}</Label>
                          {!!lvl.badge && (
                            <View
                              style={{
                                paddingHorizontal: 6,
                                paddingVertical: 2,
                                borderRadius: 6,
                                backgroundColor: 'rgba(255,255,255,0.10)',
                              }}>
                              <Label size={10} weight="600" style={{ color: 'rgba(255,255,255,0.8)' }}>
                                {lvl.badge}
                              </Label>
                            </View>
                          )}
                        </View>
                        <Label size={11.5} style={{ color: 'rgba(255,255,255,0.62)', lineHeight: 17 }}>
                          {lvl.desc}
                        </Label>
                        <View style={{ ...row, gap: 5, flexWrap: 'wrap', paddingTop: 2 }}>
                          {lvl.chips.map((ch) => (
                            <View
                              key={ch}
                              style={{
                                paddingHorizontal: 7,
                                paddingVertical: 2,
                                borderRadius: 6,
                                backgroundColor: 'rgba(255,255,255,0.055)',
                                borderWidth: 1,
                                borderColor: 'rgba(255,255,255,0.07)',
                              }}>
                              <Label size={10.5} weight="500" style={{ color: selected ? DARK.text : 'rgba(255,255,255,0.65)' }}>
                                {ch}
                              </Label>
                            </View>
                          ))}
                        </View>
                      </View>

                      <View
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: 10,
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor: selected ? DARK.accent : 'transparent',
                          borderWidth: 1.5,
                          borderColor: selected ? DARK.accent : 'rgba(255,255,255,0.22)',
                          marginTop: 2,
                        }}>
                        {selected && <Icon name="check" size={12} color={DARK.accentText} />}
                      </View>
                    </Tap>
                  );
                })}
              </View>

              <View
                style={{
                  padding: 13,
                  borderRadius: 16,
                  backgroundColor: DARK.cardMid,
                  borderWidth: 1,
                  borderColor: DARK.border,
                  gap: 10,
                }}>
                <View style={spread}>
                  <Label size={12.5} weight="700" style={{ color: DARK.text }}>
                    让 30+ 好友认识你（必填）
                  </Label>
                  <Label size={10.5} style={{ color: DARK.text3 }}>
                    之后可在我的资料卡修改
                  </Label>
                </View>

                <TextInput
                  accessibilityLabel={FRIEND_NAME_LABEL}
                  value={englishNameInput}
                  onChangeText={setEnglishNameInput}
                  maxLength={FRIEND_NAME_MAX_LENGTH}
                  placeholder={`${FRIEND_NAME_LABEL}，${FRIEND_NAME_PLACEHOLDER}`}
                  placeholderTextColor={DARK.text3}
                  style={profileInputStyle}
                />

                <View style={{ gap: 6 }}>
                  <Label size={11} style={{ color: DARK.text2 }}>练习方向</Label>
                  <View style={{ ...row, flexWrap: 'wrap', gap: 6 }}>
                    {PRACTICE_DIRECTIONS.map((opt) => {
                      const active = resolvedPersonaType === opt.id;
                      return (
                        <Tap
                          key={opt.id}
                          onPress={() => setPersonaTypeChoice(opt.id)}
                          selected={active}
                          style={{
                            paddingHorizontal: 10,
                            paddingVertical: 5,
                            borderRadius: 999,
                            backgroundColor: active ? DARK.accent : 'rgba(255,255,255,0.06)',
                            borderWidth: 1,
                            borderColor: active ? DARK.accent : DARK.border,
                          }}>
                          <Label
                            size={11.5}
                            weight={active ? '700' : '500'}
                            style={{ color: active ? DARK.accentText : DARK.text2 }}>
                            {opt.label}
                          </Label>
                        </Tap>
                      );
                    })}
                  </View>
                </View>

                <View style={{ gap: 6 }}>
                  <View style={spread}>
                    <Label size={11} style={{ color: DARK.text2 }}>{INTERESTS_LABEL}</Label>
                    <Tap onPress={() => setSelectedInterests(allInterestsSelected ? [] : [...INTEREST_PRESETS])}>
                      <Label size={11.5} weight="600" style={{ color: DARK.accent }}>
                        {allInterestsSelected ? '取消全选' : '全选'}
                      </Label>
                    </Tap>
                  </View>
                  <View style={{ ...row, flexWrap: 'wrap', gap: 6 }}>
                    {INTEREST_PRESETS.map((tag) => {
                      const active = selectedInterests.includes(tag);
                      return (
                        <Tap
                          key={tag}
                          onPress={() => toggleQuickInterest(tag)}
                          selected={active}
                          style={{
                            paddingHorizontal: 9,
                            paddingVertical: 4,
                            borderRadius: 999,
                            backgroundColor: active ? DARK.accentTint : 'rgba(255,255,255,0.05)',
                            borderWidth: 1,
                            borderColor: active ? DARK.accent : DARK.border,
                          }}>
                          <Label
                            size={11}
                            weight={active ? '700' : '500'}
                            style={{ color: active ? DARK.accent : DARK.text2 }}>
                            {tag}
                          </Label>
                        </Tap>
                      );
                    })}
                  </View>
                  <TextInput
                    accessibilityLabel="自定义兴趣"
                    value={customInterestInput}
                    onChangeText={setCustomInterestInput}
                    maxLength={CUSTOM_INTEREST_MAX_LENGTH}
                    placeholder={CUSTOM_INTEREST_PLACEHOLDER}
                    placeholderTextColor={DARK.text3}
                    style={profileInputStyle}
                  />
                </View>
              </View>
            </View>

            {/* Configured Preview + CTAs */}
            <View style={{ borderTopWidth: 1, borderTopColor: DARK.border, paddingTop: 12, gap: 10 }}>
              <View
                style={{
                  ...row,
                  gap: 8,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 12,
                  backgroundColor: DARK.cardMid,
                  borderWidth: 1,
                  borderColor: DARK.border,
                }}>
                <Dot size={7} />
                <Label size={11.5} weight="500" lines={1} style={{ ...grow, color: 'rgba(255,255,255,0.68)' }}>
                  已配好：<Text style={{ color: DARK.text, fontWeight: '600' }}>{friendName ? `${friendName}（${levelMeta.previewRate}${accentLabel}）` : `${circleMeta.filter}（${levelMeta.previewRate}）`}</Text> · {levelMeta.previewAssist}
                </Label>
              </View>

              <Button
                text={busy ? '正在打开…' : '进入第 1 轮实战对话'}
                onPress={() => void start('chat')}
                disabled={busy}
              />

              <Tap onPress={() => void start('home')} disabled={busy} style={{ paddingVertical: 4, alignItems: 'center' }}>
                <Label size={12} style={{ color: 'rgba(255,255,255,0.45)' }}>先逛逛首页今日课程</Label>
              </Tap>
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
}
