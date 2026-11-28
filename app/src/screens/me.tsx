import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Alert, AppState, KeyboardAvoidingView, Linking, Modal, Platform, ScrollView, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DEMO_USER_ID, type ApiBasicProfile, type ApiPersonaType, type ApiSpeakLevel, type ApiThemePref } from '../api';
import type { Routes } from '../navigation';
import {
  CUSTOM_INTEREST_MAX_LENGTH, CUSTOM_INTEREST_PLACEHOLDER, FRIEND_NAME_LABEL,
  FRIEND_NAME_MAX_LENGTH, FRIEND_NAME_PLACEHOLDER, INTEREST_PRESETS, INTERESTS_LABEL,
  PRACTICE_DIRECTIONS, SPEAK_LEVEL_OPTIONS,
} from '../profileOptions';
import {
  MAX_DAILY_REMINDERS,
  normalizeReminderTimes,
  parseValidHHMM,
  type LessonFilter,
} from '../progress';
import {
  cancelDailyReminder,
  getNotificationPermissionStatus,
  scheduleDailyReminders,
  useSession,
  type NotificationPermStatus,
} from '../session';
import { Avatar, Button, center, grow, Icon, Label, LevelBars, Panel, Pill, row, Sheet, spread, Tap } from '../ui';

const REMINDER_OPTIONS = ['07:30', '08:00', '08:30', '12:30', '18:30', '20:30', '21:00', '22:00'];
const REMINDER_PRIORITY = ['08:30', '20:30', '12:30', '18:30', '21:00', '07:30', '08:00', '22:00'];
const REMINDER_FALLBACK_SLOTS = ['10:00', '15:00', '19:30'];
const REMINDER_COUNT_PRESETS = [1, 2, 3, 4, 5];
const DND_START_OPTIONS = ['21:30', '22:00', '22:30', '23:00', '23:30'];
const DND_END_OPTIONS = ['06:30', '07:00', '07:30', '08:00', '08:30'];

const GENDER_OPTIONS: { value: ApiBasicProfile['gender']; label: string }[] = [
  { value: null, label: '不填写' },
  { value: 'MALE', label: '男' },
  { value: 'FEMALE', label: '女' },
  { value: 'OTHER', label: '其他' },
];
const BASIC_PROFILE_FIELDS = [
  { key: 'city', label: '城市', placeholder: '例如 广州', maxLength: 40 },
  { key: 'occupation', label: '职业', placeholder: '例如 设计师', maxLength: 40 },
  { key: 'recentPlan', label: '近期计划', placeholder: '例如 下个月去日本旅行', maxLength: 80 },
] as const;
const EMPTY_BASIC_PROFILE: ApiBasicProfile = { gender: null, city: '', occupation: '', recentPlan: '', customInterest: '' };

const THEME_OPTIONS: Array<{
  id: 'system' | 'dark' | 'light';
  api: ApiThemePref;
  title: string;
  short: string;
  desc: string;
}> = [
  {
    id: 'system',
    api: 'SYSTEM',
    title: '跟随系统',
    short: '跟随系统',
    desc: '随手机系统外观自动切换浅色或深色模式',
  },
  {
    id: 'dark',
    api: 'DARK',
    title: '深色模式',
    short: '深色',
    desc: '95% 纯净暗黑画布 + 5% 荧光绿',
  },
  {
    id: 'light',
    api: 'LIGHT',
    title: '浅色模式',
    short: '浅色',
    desc: '95% 纯净浅白画布 + 5% 荧光绿',
  },
];

function SettingRow({
  title,
  subtitle,
  right,
  onPress,
  onRightPress,
  rightLabel,
  last = false,
}: {
  title: string;
  subtitle?: string;
  right: ReactNode;
  onPress: () => void;
  onRightPress?: () => void;
  rightLabel?: string;
  last?: boolean;
}) {
  const { theme } = useSession();
  const baseStyle = {
    ...spread,
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderBottomWidth: last ? 0 : 1,
    borderBottomColor: theme.border,
  };

  if (onRightPress) {
    return (
      <View style={baseStyle}>
        <Tap onPress={onPress} style={[grow, { gap: 2 }]}>
          <Label size={14.5} weight="600">{title}</Label>
          {!!subtitle && <Label size={11.5} tone="muted">{subtitle}</Label>}
        </Tap>
        <Tap onPress={onRightPress} label={rightLabel ?? title}>
          {right}
        </Tap>
      </View>
    );
  }

  return (
    <Tap onPress={onPress} style={baseStyle}>
      <View style={[grow, { gap: 2 }]}>
        <Label size={14.5} weight="600">{title}</Label>
        {!!subtitle && <Label size={11.5} tone="muted">{subtitle}</Label>}
      </View>
      {right}
    </Tap>
  );
}

function Toggle({ active }: { active: boolean }) {
  const { theme } = useSession();
  return (
    <View
      style={{
        ...row,
        width: 44,
        height: 26,
        padding: 3,
        borderRadius: 13,
        justifyContent: active ? 'flex-end' : 'flex-start',
        backgroundColor: active ? theme.accent : theme.surface2,
      }}>
      <View style={{ backgroundColor: '#FFFFFF', width: 20, height: 20, borderRadius: 10 }} />
    </View>
  );
}

function SectionLabel({ text }: { text: string }) {
  return (
    <Label size={12} weight="600" tone="muted" style={{ marginHorizontal: 20, marginTop: 16, marginBottom: 6 }}>
      {text}
    </Label>
  );
}

export function MeTab({ navigation }: { navigation: NativeStackNavigationProp<Routes, 'Home'> }) {
  const open = navigation.navigate;
  const {
    theme, progress, dark, announce, authUserId, serverUser, serverStats, defaultFriendId,
    update, updateUserPrefs, resetOnboardingState,
  } = useSession();

  const [editingProfile, setEditingProfile] = useState(false);
  const [editingPersona, setEditingPersona] = useState(false);
  const [nickInput, setNickInput] = useState('');
  const [initialInput, setInitialInput] = useState('');
  const [englishNameInput, setEnglishNameInput] = useState('');
  const [interestsInput, setInterestsInput] = useState<string[]>([]);
  const [interestOptions, setInterestOptions] = useState(INTEREST_PRESETS);
  const [basicProfileInput, setBasicProfileInput] = useState(EMPTY_BASIC_PROFILE);
  const [pickingGender, setPickingGender] = useState(false);
  const [savingPersona, setSavingPersona] = useState(false);
  const [directionInput, setDirectionInput] = useState<ApiPersonaType>('TRADE_GLOBAL');
  const [levelInput, setLevelInput] = useState<ApiSpeakLevel>('STUCK');
  const [clearMemory, setClearMemory] = useState(false);
  const [pickingReminder, setPickingReminder] = useState(false);
  const [customTimeInput, setCustomTimeInput] = useState('');
  const [pickingDnd, setPickingDnd] = useState(false);
  const [pickingTheme, setPickingTheme] = useState(false);
  const [showDevTools, setShowDevTools] = useState(false);
  const [notifPerm, setNotifPerm] = useState<NotificationPermStatus>('undetermined');

  const refreshNotifPerm = useCallback(() => {
    void getNotificationPermissionStatus().then(setNotifPerm).catch(() => undefined);
  }, []);

  useEffect(() => {
    refreshNotifPerm();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshNotifPerm();
    });
    return () => sub.remove();
  }, [refreshNotifPerm]);

  const currentCircle = serverUser?.focusCircle ?? progress.profile?.circle;
  const currentDirectionId = serverUser?.personaType ??
    (currentCircle === 'SOCIAL' ? 'DAILY_DOMESTIC' : currentCircle === 'LIFE' ? 'ABROAD_PREP' : 'TRADE_GLOBAL');
  const currentDirection = PRACTICE_DIRECTIONS.find(({ id }) => id === currentDirectionId);
  const currentLevel = SPEAK_LEVEL_OPTIONS.find((level) =>
    serverUser?.speakLevel ? level.apiValue === serverUser.speakLevel : level.id === progress.profile?.level,
  ) ?? SPEAK_LEVEL_OPTIONS[1];
  const currentThemeOption = THEME_OPTIONS.find((t) => t.id === progress.theme) ?? THEME_OPTIONS[1];

  const notes = Object.values(progress.notes);
  const localVoiceMastered = notes.filter((note) => note.voiceMastered).length;
  const localWarmupCount = notes.length - localVoiceMastered;
  const serverTotal = serverStats.reserveTotal + serverStats.masteredTotal;
  const voiceMasteredCount = notes.length > 0 ? localVoiceMastered : serverStats.voiceMasteredTotal;
  const reserveCount = notes.length > 0
    ? localWarmupCount
    : Math.max(0, serverTotal - serverStats.voiceMasteredTotal);
  const streakCount = serverStats.streakDays;

  const displayName = serverUser?.nickname?.trim() || '开聊学员';
  const displayInitial = serverUser?.avatarInitial?.trim() || '我';
  const userInterests = serverUser?.interests ?? [];
  const basicProfile = serverUser?.basicProfile;
  const personalSummary = [serverUser?.englishName?.trim() || displayName, userInterests[0]]
    .filter(Boolean).join(' · ');
  const profileInputStyle = {
    minHeight: 40, paddingHorizontal: 12, borderRadius: 11, borderWidth: 1,
    borderColor: theme.borderStrong, backgroundColor: theme.surface, color: theme.text, fontSize: 13,
  };

  function showNotes(filter?: LessonFilter) {
    open('Notes', { filter });
  }

  function openPersonaEditor() {
    setEnglishNameInput(serverUser?.englishName ?? '');
    setDirectionInput(currentDirectionId);
    setLevelInput(currentLevel.apiValue);
    setClearMemory(false);
    const customInterest = basicProfile?.customInterest ?? userInterests.find((tag) => !INTEREST_PRESETS.includes(tag)) ?? '';
    const selected = userInterests.filter((tag) => tag !== customInterest);
    setInterestsInput(selected);
    setInterestOptions([...new Set([...INTEREST_PRESETS, ...selected])]);
    setBasicProfileInput({ ...EMPTY_BASIC_PROFILE, ...basicProfile, customInterest });
    setPickingGender(false);
    setEditingPersona(true);
  }

  function closePersonaEditor() {
    if (!savingPersona) setEditingPersona(false);
  }

  function toggleInterest(tag: string) {
    setInterestsInput((prev) =>
      prev.includes(tag)
        ? prev.filter((item) => item !== tag)
        : [...prev, tag],
    );
  }

  async function savePersona() {
    const englishName = englishNameInput.trim();
    const customInterest = basicProfileInput.customInterest.trim();
    const interests = [...new Set([...interestsInput, customInterest].filter(Boolean))];
    if (savingPersona || !englishName || interests.length === 0) return;
    setSavingPersona(true);
    try {
      const saved = await updateUserPrefs({
        englishName,
        ...(directionInput !== currentDirectionId ? { personaType: directionInput } : {}),
        ...(levelInput !== currentLevel.apiValue ? { speakLevel: levelInput } : {}),
        ...(clearMemory ? { globalMemory: null } : {}),
        interests,
        basicProfile: {
          gender: basicProfileInput.gender,
          city: basicProfileInput.city.trim(),
          occupation: basicProfileInput.occupation.trim(),
          recentPlan: basicProfileInput.recentPlan.trim(),
          customInterest: interestOptions.includes(customInterest) ? '' : customInterest,
        },
      });
      if (saved) {
        setEditingPersona(false);
        announce('资料卡已更新');
      }
    } finally {
      setSavingPersona(false);
    }
  }

  function openProfileEditor() {
    setNickInput(displayName);
    setInitialInput(displayInitial);
    setEditingProfile(true);
  }

  function saveProfile() {
    const nickname = nickInput.trim();
    const avatarInitial = initialInput.trim().slice(0, 2);
    if (!nickname) {
      announce('昵称不能为空');
      return;
    }
    setEditingProfile(false);
    void updateUserPrefs({
      nickname,
      ...(avatarInitial ? { avatarInitial } : {}),
    });
    announce('资料已更新');
  }

  const reminderTimes = normalizeReminderTimes(progress.reminderTimes, progress.reminder);
  const displayTimeOptions = Array.from(new Set([...REMINDER_OPTIONS, ...reminderTimes]))
    .sort((a, b) => a.localeCompare(b));

  function applyReminderTimes(nextRaw: string[], toastText?: string) {
    const next = normalizeReminderTimes(nextRaw, reminderTimes[0]);
    void updateUserPrefs({ reminderEnabled: true, reminderTimes: next });
    void scheduleDailyReminders(next, true)
      .then((ok) => {
        refreshNotifPerm();
        announce(
          ok
            ? (toastText ?? `已设为每天 ${next.length} 次提醒`)
            : `已保存每天 ${next.length} 次提醒，通知需要系统授权`,
        );
      })
      .catch(() => announce('提醒设置已保存，暂时无法安排通知'));
  }

  function toggleReminderEnabled(nextEnabled: boolean) {
    void updateUserPrefs({
      reminderEnabled: nextEnabled,
      ...(nextEnabled ? { reminderTimes } : {}),
    });
    if (!nextEnabled) {
      void cancelDailyReminder();
      announce('已关闭每日提醒');
      return;
    }
    void scheduleDailyReminders(reminderTimes, true)
      .then((ok) => {
        refreshNotifPerm();
        announce(
          ok
            ? `已开启每日提醒（每天 ${reminderTimes.length} 次）`
            : '已开启提醒，请在系统设置中允许通知',
        );
      })
      .catch(() => announce('提醒状态已保存，暂时无法安排通知'));
  }

  function setReminderCount(targetCount: number) {
    const clamped = Math.min(MAX_DAILY_REMINDERS, Math.max(1, targetCount));
    if (clamped === reminderTimes.length) return;
    let next: string[];
    if (clamped > reminderTimes.length) {
      next = [...reminderTimes];
      for (const candidate of [...REMINDER_PRIORITY, ...REMINDER_FALLBACK_SLOTS]) {
        if (next.length >= clamped) break;
        if (!next.includes(candidate)) next.push(candidate);
      }
    } else {
      const rank = (time: string) => {
        const idx = REMINDER_PRIORITY.indexOf(time);
        return idx >= 0 ? idx : -1;
      };
      const prioritized = [...reminderTimes].sort((a, b) => {
        const ra = rank(a);
        const rb = rank(b);
        if (ra === -1 && rb === -1) return a.localeCompare(b);
        if (ra === -1) return -1;
        if (rb === -1) return 1;
        return ra - rb;
      });
      next = prioritized.slice(0, clamped);
    }
    applyReminderTimes(next, `每日推送已设为 ${clamped} 次`);
  }

  function toggleReminderSlot(time: string) {
    if (reminderTimes.includes(time)) {
      if (reminderTimes.length <= 1) {
        announce('至少保留 1 个提醒时间，想关闭请点上方开关');
        return;
      }
      const next = reminderTimes.filter((t) => t !== time);
      applyReminderTimes(next, `已移除 ${time}（每天 ${next.length} 次）`);
      return;
    }
    if (reminderTimes.length >= MAX_DAILY_REMINDERS) {
      announce(`每天最多设置 ${MAX_DAILY_REMINDERS} 次提醒`);
      return;
    }
    const next = [...reminderTimes, time];
    applyReminderTimes(next, `已添加 ${time}（每天 ${next.length} 次）`);
  }

  function addCustomReminderTime() {
    const parsed = parseValidHHMM(customTimeInput);
    if (!parsed) {
      announce('请输入有效时间，如 09:30');
      return;
    }
    if (reminderTimes.includes(parsed)) {
      setCustomTimeInput('');
      announce(`${parsed} 已在提醒列表中`);
      return;
    }
    if (reminderTimes.length >= MAX_DAILY_REMINDERS) {
      announce(`每天最多设置 ${MAX_DAILY_REMINDERS} 次提醒`);
      return;
    }
    setCustomTimeInput('');
    applyReminderTimes([...reminderTimes, parsed], `已添加 ${parsed}（每天 ${reminderTimes.length + 1} 次）`);
  }

  function toggleDnd(nextEnabled: boolean) {
    void updateUserPrefs({ dndEnabled: nextEnabled });
    announce(
      nextEnabled
        ? `已开启夜间免打扰（${progress.dndStart} - ${progress.dndEnd}）`
        : '已关闭夜间免打扰',
    );
  }

  function updateDndWindow(patch: { dndStart?: string; dndEnd?: string }) {
    const nextStart = patch.dndStart ?? progress.dndStart;
    const nextEnd = patch.dndEnd ?? progress.dndEnd;
    void updateUserPrefs({
      ...patch,
      ...(!progress.dnd ? { dndEnabled: true } : {}),
    });
    announce(`免打扰时段已设为 ${nextStart} - ${nextEnd}`);
  }

  function selectTheme(opt: (typeof THEME_OPTIONS)[number]) {
    setPickingTheme(false);
    if (opt.id === progress.theme) return;
    void updateUserPrefs({ theme: opt.api });
    announce(`外观模式已切换为：${opt.title}`);
  }

  function confirmReset() {
    Alert.alert('重置全部记录？', '将清空当前账号的引导与首聊记录，重新从第 1 页开始体验。', [
      { text: '取消', style: 'cancel' },
      {
        text: '确认重置',
        style: 'destructive',
        onPress: () => {
          void resetOnboardingState().then(() => {
            navigation.reset({ index: 0, routes: [{ name: 'Onboarding' }] });
          });
        },
      },
    ]);
  }

  const reminderPillText = !progress.reminderEnabled
    ? '已关闭'
    : notifPerm === 'denied'
      ? (reminderTimes.length === 1 ? `${reminderTimes[0]} · 未授权` : `每天 ${reminderTimes.length} 次 · 未授权`)
      : (reminderTimes.length === 1 ? reminderTimes[0] : `每天 ${reminderTimes.length} 次`);

  return (
    <>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 24 }}>
        <Tap
          onPress={openProfileEditor}
          label="编辑昵称与头像"
          style={{
            ...spread,
            gap: 12,
            marginHorizontal: 16,
            marginTop: 12,
            padding: 16,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: theme.border,
            backgroundColor: theme.surface,
          }}>
          <View style={[row, grow, { gap: 12 }]}>
            <Avatar initial={displayInitial} />
            <View style={grow}>
              <Label size={16} weight="700" lines={1}>{displayName}</Label>
              <Label size={12} tone="muted" lines={1}>轻点修改昵称与头像首字</Label>
            </View>
          </View>
          <Icon name="next" size={16} color={theme.text3} />
        </Tap>

        <View style={[row, { gap: 10, paddingHorizontal: 16, paddingTop: 14 }]}>
          {[
            { value: voiceMasteredCount, text: '语音已掌握', tap: () => showNotes('voice'), lime: true },
            { value: reserveCount, text: '储备 / 热身中', tap: () => showNotes('learning') },
            {
              value: `${streakCount} 天`,
              text: '连续开口',
              tap: () => {
                if (defaultFriendId) open('Chat', { id: defaultFriendId });
                else announce('正在同步好友列表，请稍候');
              },
            },
          ].map((stat) => (
            <Tap
              key={stat.text}
              onPress={stat.tap}
              style={{
                ...center,
                ...grow,
                minHeight: 68,
                gap: 3,
                padding: 8,
                backgroundColor: theme.surface,
                borderRadius: 15,
                borderWidth: 1,
                borderColor: theme.border,
              }}>
              <View style={[row, { gap: 4 }]}>
                {stat.lime && <Icon name="mic" size={14} color={dark ? theme.accent : theme.text} />}
                <Label size={20} weight="700" tone={stat.lime && dark ? 'accent' : 'ink'}>{stat.value}</Label>
              </View>
              <Label size={11} tone="muted">{stat.text}</Label>
            </Tap>
          ))}
        </View>

        <View style={[spread, { marginHorizontal: 20, marginTop: 12 }]}>
          <Label size={12} weight="600" tone="muted">我的资料卡</Label>
          <Tap onPress={openPersonaEditor} label="编辑我的资料卡" style={[center, { minHeight: 44, minWidth: 44 }]}>
            <Label size={13} weight="600" tone="accent">编辑</Label>
          </Tap>
        </View>
        <Panel style={{ marginHorizontal: 16, padding: 0, gap: 0, overflow: 'hidden' }}>
          {[
            { title: '个人资料', value: personalSummary },
            { title: '练习方向', value: currentDirection?.label },
            { title: '开口难度', value: currentLevel.short },
          ].map(({ title, value }, index) => (
            <View key={title} style={[spread, {
              gap: 12,
              paddingVertical: 14,
              paddingHorizontal: 16,
              borderBottomWidth: index === 2 ? 0 : 1,
              borderBottomColor: theme.border,
            }]}>
              <Label size={14.5} weight="600">{title}</Label>
              <Label size={13} tone="dim" lines={1} style={{ flexShrink: 1, textAlign: 'right' }}>{value}</Label>
            </View>
          ))}
        </Panel>

        <SectionLabel text="提醒与外观" />
        <Panel style={{ marginHorizontal: 16, padding: 0, gap: 0, overflow: 'hidden' }}>
          <SettingRow
            title="每日提醒"
            subtitle={
              !progress.reminderEnabled
                ? '已关闭定时开口提醒'
                : notifPerm === 'denied'
                  ? '系统通知权限未开启，点击前往设置'
                  : reminderTimes.length === 1
                    ? '按时发送轻量开口提醒'
                    : reminderTimes.join(' · ')
            }
            right={
              <View style={[row, { gap: 6 }]}>
                <Pill text={reminderPillText} />
                <Icon name="next" size={15} color={theme.text3} />
              </View>
            }
            onPress={() => {
              refreshNotifPerm();
              setPickingReminder(true);
            }}
          />
          <SettingRow
            title="夜间免打扰"
            subtitle={
              progress.dnd
                ? `${progress.dndStart} - ${progress.dndEnd} 暂停好友主动来信 · 点此改时段`
                : `已关闭（默认 ${progress.dndStart} - ${progress.dndEnd}）· 点此改时段`
            }
            right={<Toggle active={progress.dnd} />}
            rightLabel={progress.dnd ? '关闭夜间免打扰' : '开启夜间免打扰'}
            onPress={() => setPickingDnd(true)}
            onRightPress={() => toggleDnd(!progress.dnd)}
          />
          <SettingRow
            title="外观模式"
            subtitle={currentThemeOption.desc}
            right={
              <View style={[row, { gap: 6 }]}>
                <Pill text={currentThemeOption.short} />
                <Icon name="next" size={15} color={theme.text3} />
              </View>
            }
            onPress={() => setPickingTheme(true)}
            last
          />
        </Panel>

        <SectionLabel text="账号" />
        <Panel style={{ marginHorizontal: 16, padding: 0, gap: 0, overflow: 'hidden' }}>
          <SettingRow
            title="账号与内测登录"
            subtitle={authUserId === DEMO_USER_ID ? '当前：内测体验账号' : `当前：${serverUser?.phone ?? authUserId}`}
            right={<Icon name="next" size={16} color={theme.text3} />}
            onPress={() => open('Login')}
            last
          />
        </Panel>

        <View style={{ marginHorizontal: 16, marginTop: 12 }}>
          <Tap onPress={() => setShowDevTools((v) => !v)} style={{ ...spread, paddingVertical: 10, paddingHorizontal: 4 }}>
            <Label size={12} weight="600" tone="muted">内测与调试</Label>
            <Icon name={showDevTools ? 'up' : 'down'} size={15} color={theme.text3} />
          </Tap>
          {showDevTools && (
            <Panel style={{ padding: 0, gap: 0, overflow: 'hidden' }}>
              <SettingRow
                title="体验开屏互动引导"
                subtitle="从第 1 页完整体验深色引导"
                right={<Icon name="next" size={16} color={theme.text3} />}
                onPress={() => open('Onboarding')}
              />
              <SettingRow
                title="重置为全新用户"
                subtitle="清空引导与首聊记录，从头复测首日闭环"
                right={<Pill text="重置" />}
                onPress={confirmReset}
                last
              />
            </Panel>
          )}
        </View>
      </ScrollView>

      {editingProfile && (
        <Sheet onClose={() => setEditingProfile(false)}>
          <View style={spread}>
            <Label size={16} weight="700">编辑昵称与头像</Label>
            <Pill text="取消" onPress={() => setEditingProfile(false)} />
          </View>
          <View style={{ gap: 6 }}>
            <Label size={12} tone="muted">昵称</Label>
            <TextInput
              value={nickInput}
              onChangeText={setNickInput}
              maxLength={24}
              placeholder="输入昵称"
              placeholderTextColor={theme.text3}
              style={{
                height: 42,
                paddingHorizontal: 12,
                borderRadius: 11,
                borderWidth: 1,
                borderColor: theme.borderStrong,
                backgroundColor: theme.surface,
                color: theme.text,
                fontSize: 14,
              }}
            />
          </View>
          <View style={{ gap: 6 }}>
            <Label size={12} tone="muted">头像首字（1~2 个字符）</Label>
            <TextInput
              value={initialInput}
              onChangeText={setInitialInput}
              maxLength={2}
              placeholder="例如 X 或 我"
              placeholderTextColor={theme.text3}
              style={{
                height: 42,
                paddingHorizontal: 12,
                borderRadius: 11,
                borderWidth: 1,
                borderColor: theme.borderStrong,
                backgroundColor: theme.surface,
                color: theme.text,
                fontSize: 14,
              }}
            />
          </View>
          <Button text="保存资料" onPress={saveProfile} />
        </Sheet>
      )}

      {editingPersona && (
        <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={closePersonaEditor}>
          <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={grow}>
              <View style={[spread, { paddingHorizontal: 18, minHeight: 50, borderBottomWidth: 1, borderBottomColor: theme.border }]}>
                <Label size={17} weight="700">编辑我的资料卡</Label>
                <Pill text="取消" disabled={savingPersona} onPress={closePersonaEditor} />
              </View>
              <ScrollView
                style={grow}
                contentContainerStyle={{ padding: 18, gap: 16 }}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}>
                <View style={{ gap: 7 }}>
                  <View style={[row, { gap: 8, flexWrap: 'wrap' }]}>
                    <Label size={15} weight="700">个人资料</Label>
                    <View style={{ backgroundColor: theme.accent, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 }}>
                      <Label size={10} weight="700" style={{ color: theme.accentText }}>重要</Label>
                    </View>
                  </View>
                  <Label size={12} tone="dim" style={{ lineHeight: 18 }}>
                    请尽量填完整。{'\n'}每日单词、句型、阅读和好友话题，会参考你的个人资料来安排。
                  </Label>
                </View>
                <View style={{ gap: 6 }}>
                  <Label size={12} tone="muted">{FRIEND_NAME_LABEL}（必填）</Label>
                  <TextInput
                    accessibilityLabel={FRIEND_NAME_LABEL}
                    value={englishNameInput}
                    onChangeText={setEnglishNameInput}
                    maxLength={FRIEND_NAME_MAX_LENGTH}
                    placeholder={FRIEND_NAME_PLACEHOLDER}
                    placeholderTextColor={theme.text3}
                    style={{
                      height: 40,
                      paddingHorizontal: 12,
                      borderRadius: 11,
                      borderWidth: 1,
                      borderColor: theme.borderStrong,
                      backgroundColor: theme.surface,
                      color: theme.text,
                      fontSize: 13.5,
                    }}
                  />
                </View>
                <View style={{ gap: 6 }}>
                  <Label size={12} tone="muted">{INTERESTS_LABEL}</Label>
                  <View style={{ ...row, flexWrap: 'wrap', gap: 7 }}>
                    {interestOptions.map((tag) => {
                      const active = interestsInput.includes(tag);
                      return (
                        <Pill
                          key={tag}
                          text={tag}
                          active={active}
                          onPress={() => toggleInterest(tag)}
                          style={{ minHeight: 30, paddingHorizontal: 10 }}
                        />
                      );
                    })}
                  </View>
                  <TextInput
                    accessibilityLabel="自定义兴趣"
                    value={basicProfileInput.customInterest}
                    onChangeText={(customInterest) => setBasicProfileInput((prev) => ({ ...prev, customInterest }))}
                    maxLength={CUSTOM_INTEREST_MAX_LENGTH}
                    placeholder={CUSTOM_INTEREST_PLACEHOLDER}
                    placeholderTextColor={theme.text3}
                    style={profileInputStyle}
                  />
                </View>
                <View style={{ gap: 9 }}>
                  <Label size={13} weight="700">基本资料（均可选）</Label>
                  <Tap label="选择性别" expanded={pickingGender} onPress={() => setPickingGender((open) => !open)} style={[profileInputStyle, spread]}>
                    <Label size={13}>性别</Label>
                    <View style={[row, { gap: 6 }]}>
                      <Label size={13} tone="muted">{GENDER_OPTIONS.find((option) => option.value === basicProfileInput.gender)?.label}</Label>
                      <Icon name={pickingGender ? 'up' : 'down'} size={14} color={theme.text3} />
                    </View>
                  </Tap>
                  {pickingGender && (
                    <View style={[row, { gap: 6, flexWrap: 'wrap' }]}>
                      {GENDER_OPTIONS.map(({ value, label }) => (
                        <Pill key={label} text={label} active={basicProfileInput.gender === value} onPress={() => {
                          setBasicProfileInput((prev) => ({ ...prev, gender: value }));
                          setPickingGender(false);
                        }} />
                      ))}
                    </View>
                  )}
                  {BASIC_PROFILE_FIELDS.map(({ key, label, placeholder, maxLength }) => (
                    <View key={key} style={{ gap: 5 }}>
                      <Label size={12} tone="muted">{label}</Label>
                      <TextInput
                        accessibilityLabel={label}
                        value={basicProfileInput[key]}
                        onChangeText={(value) => setBasicProfileInput((prev) => ({ ...prev, [key]: value }))}
                        maxLength={maxLength}
                        placeholder={placeholder}
                        placeholderTextColor={theme.text3}
                        style={profileInputStyle}
                      />
                    </View>
                  ))}
                </View>
                {!!serverUser?.globalMemory && (
                  <View style={{ padding: 10, borderRadius: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 6 }}>
                    <View style={spread}>
                      <Label size={11.5} weight="600" tone="muted">聊天中自动记住的近况</Label>
                      <Pill
                        text={clearMemory ? '撤销清空' : '清空记忆'}
                        style={{ minHeight: 24, paddingHorizontal: 8 }}
                        disabled={savingPersona}
                        onPress={() => setClearMemory((pending) => !pending)}
                      />
                    </View>
                    <Label size={12} tone="dim" style={{ lineHeight: 17 }}>{clearMemory ? '保存后清空' : serverUser.globalMemory}</Label>
                  </View>
                )}
                <View style={{ gap: 6 }}>
                  <Label size={15} weight="700">练习方向</Label>
                  <Label size={12} tone="muted">影响优先收到的好友来信、每日单词、句型和阅读</Label>
                </View>
                <View style={{ gap: 8 }}>
                  {PRACTICE_DIRECTIONS.map((direction) => {
                    const selected = direction.id === directionInput;
                    return (
                      <Tap
                        key={direction.id}
                        selected={selected}
                        disabled={savingPersona}
                        onPress={() => setDirectionInput(direction.id)}
                        style={{
                          ...spread,
                          gap: 12,
                          padding: 14,
                          borderRadius: 14,
                          backgroundColor: theme.surface,
                          borderWidth: 1.5,
                          borderColor: selected ? theme.accent : theme.border,
                        }}>
                        <View style={[grow, { gap: 3 }]}>
                          <Label size={15} weight="700">{direction.label}</Label>
                          <Label size={12} tone="muted">{direction.desc}</Label>
                        </View>
                        {selected && (
                          <View style={{ ...center, width: 22, height: 22, borderRadius: 11, backgroundColor: theme.accent }}>
                            <Icon name="check" size={13} color={theme.accentText} />
                          </View>
                        )}
                      </Tap>
                    );
                  })}
                </View>
                <Label size={15} weight="700">开口难度</Label>
                <View style={{ gap: 8 }}>
                  {SPEAK_LEVEL_OPTIONS.map((lvl) => {
                    const selected = lvl.apiValue === levelInput;
                    return (
                      <Tap
                        key={lvl.id}
                        selected={selected}
                        disabled={savingPersona}
                        onPress={() => setLevelInput(lvl.apiValue)}
                        style={{
                          ...row,
                          gap: 12,
                          padding: 14,
                          borderRadius: 14,
                          backgroundColor: theme.surface,
                          borderWidth: 1.5,
                          borderColor: selected ? theme.accent : theme.border,
                        }}>
                        <View
                          style={{
                            ...center,
                            width: 34,
                            height: 34,
                            borderRadius: 10,
                            backgroundColor: selected ? theme.accent : theme.surface2,
                          }}>
                          <LevelBars
                            barsLit={lvl.bars}
                            activeColor={selected ? theme.accentText : theme.text}
                            mutedColor={selected ? 'rgba(17,17,17,0.22)' : theme.borderStrong}
                            size={18}
                          />
                        </View>
                        <View style={[grow, { gap: 3 }]}>
                          <Label size={14.5} weight="700">{lvl.title}</Label>
                          <Label size={12} tone="muted">{lvl.desc}</Label>
                        </View>
                        {selected && (
                          <View style={{ ...center, width: 22, height: 22, borderRadius: 11, backgroundColor: theme.accent }}>
                            <Icon name="check" size={13} color={theme.accentText} />
                          </View>
                        )}
                      </Tap>
                    );
                  })}
                </View>
              </ScrollView>
              <View style={{ paddingHorizontal: 18, paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.border }}>
                <Button
                  text={savingPersona ? '保存中…' : '保存资料卡'}
                  disabled={savingPersona || !englishNameInput.trim() || (!interestsInput.length && !basicProfileInput.customInterest.trim())}
                  onPress={() => void savePersona()}
                />
              </View>
            </KeyboardAvoidingView>
          </SafeAreaView>
        </Modal>
      )}

      {pickingReminder && (
        <Sheet onClose={() => setPickingReminder(false)}>
          <View style={spread}>
            <Label size={16} weight="700">每日开口提醒</Label>
            <Pill text="完成" onPress={() => setPickingReminder(false)} />
          </View>

          <ScrollView style={{ maxHeight: 480 }} contentContainerStyle={{ gap: 12 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <Tap
              onPress={() => toggleReminderEnabled(!progress.reminderEnabled)}
              style={{
                ...spread,
                padding: 14,
                borderRadius: 14,
                backgroundColor: theme.surface,
                borderWidth: 1,
                borderColor: theme.border,
              }}>
              <View style={[grow, { gap: 2 }]}>
                <Label size={14.5} weight="600">开启每日提醒</Label>
                <Label size={11.5} tone="muted">
                  {progress.reminderEnabled
                    ? `每天到点推送 ${reminderTimes.length} 条轻量开口提醒`
                    : '已暂停每日定时提醒'}
                </Label>
              </View>
              <Toggle active={progress.reminderEnabled} />
            </Tap>

            {progress.reminderEnabled && notifPerm === 'denied' && (
              <Panel style={{ ...spread, gap: 10, padding: 12, borderColor: theme.borderStrong }}>
                <Label size={12} tone="dim" style={grow}>
                  系统通知权限未开启，提醒将无法送达
                </Label>
                <Pill text="去系统设置" onPress={() => void Linking.openSettings()} />
              </Panel>
            )}

            {progress.reminderEnabled ? (
              <>
                <View style={{ gap: 8 }}>
                  <View style={spread}>
                    <Label size={12} tone="muted">每日推送次数</Label>
                    <View style={[row, { gap: 8 }]}>
                      <Pill
                        text="−"
                        disabled={reminderTimes.length <= 1}
                        onPress={() => setReminderCount(reminderTimes.length - 1)}
                        style={{ minWidth: 32, minHeight: 28, paddingHorizontal: 8 }}
                      />
                      <Label size={13} weight="700">{reminderTimes.length} 次/天</Label>
                      <Pill
                        text="+"
                        disabled={reminderTimes.length >= MAX_DAILY_REMINDERS}
                        onPress={() => setReminderCount(reminderTimes.length + 1)}
                        style={{ minWidth: 32, minHeight: 28, paddingHorizontal: 8 }}
                      />
                    </View>
                  </View>
                  <View style={{ ...row, flexWrap: 'wrap', gap: 8 }}>
                    {REMINDER_COUNT_PRESETS.map((count) => (
                      <Pill
                        key={count}
                        text={`${count} 次`}
                        active={reminderTimes.length === count}
                        onPress={() => setReminderCount(count)}
                        style={{ minWidth: 56, minHeight: 32 }}
                      />
                    ))}
                  </View>
                </View>

                <View style={{ gap: 8 }}>
                  <View style={spread}>
                    <Label size={12} tone="muted">选择提醒时间（可多选）</Label>
                    <Label size={11.5} tone="muted">{reminderTimes.length} / {MAX_DAILY_REMINDERS}</Label>
                  </View>
                  <View style={{ ...row, flexWrap: 'wrap', gap: 8 }}>
                    {displayTimeOptions.map((t) => (
                      <Pill
                        key={t}
                        text={t}
                        active={reminderTimes.includes(t)}
                        onPress={() => toggleReminderSlot(t)}
                        style={{ minWidth: 74, minHeight: 34 }}
                      />
                    ))}
                  </View>
                </View>

                <View style={{ gap: 6 }}>
                  <Label size={12} tone="muted">自定义时间点</Label>
                  <View style={[row, { gap: 8 }]}>
                    <TextInput
                      value={customTimeInput}
                      onChangeText={setCustomTimeInput}
                      onSubmitEditing={addCustomReminderTime}
                      maxLength={5}
                      keyboardType="numbers-and-punctuation"
                      returnKeyType="done"
                      placeholder="自定义时间，如 09:30"
                      placeholderTextColor={theme.text3}
                      style={[
                        grow,
                        {
                          height: 38,
                          paddingHorizontal: 12,
                          borderRadius: 11,
                          borderWidth: 1,
                          borderColor: theme.borderStrong,
                          backgroundColor: theme.surface,
                          color: theme.text,
                          fontSize: 13.5,
                        },
                      ]}
                    />
                    <Pill
                      text="+ 添加"
                      onPress={addCustomReminderTime}
                      style={{ minHeight: 38, paddingHorizontal: 14 }}
                    />
                  </View>
                </View>
              </>
            ) : (
              <Label size={12} tone="muted">
                已暂停每日定时提醒，随时可重新开启。
              </Label>
            )}
          </ScrollView>
        </Sheet>
      )}

      {pickingDnd && (
        <Sheet onClose={() => setPickingDnd(false)}>
          <View style={spread}>
            <Label size={16} weight="700">夜间免打扰时段</Label>
            <Pill text="完成" onPress={() => setPickingDnd(false)} />
          </View>

          <Tap
            onPress={() => toggleDnd(!progress.dnd)}
            style={{
              ...spread,
              padding: 14,
              borderRadius: 14,
              backgroundColor: theme.surface,
              borderWidth: 1,
              borderColor: theme.border,
            }}>
            <View style={[grow, { gap: 2 }]}>
              <Label size={14.5} weight="600">开启夜间免打扰</Label>
              <Label size={11.5} tone="muted">
                当前时段：{progress.dndStart} - {progress.dndEnd}
              </Label>
            </View>
            <Toggle active={progress.dnd} />
          </Tap>

          <View style={{ gap: 8, opacity: dark && !progress.dnd ? 0.55 : 1 }}>
            <Label size={12} tone="muted">开始静音（晚间）</Label>
            <View style={{ ...row, flexWrap: 'wrap', gap: 8 }}>
              {DND_START_OPTIONS.map((t) => (
                <Pill
                  key={t}
                  text={t}
                  active={progress.dndStart === t}
                  onPress={() => updateDndWindow({ dndStart: t })}
                  style={{ minWidth: 68, minHeight: 34 }}
                />
              ))}
            </View>
          </View>

          <View style={{ gap: 8, opacity: dark && !progress.dnd ? 0.55 : 1 }}>
            <Label size={12} tone="muted">恢复推送（次晨）</Label>
            <View style={{ ...row, flexWrap: 'wrap', gap: 8 }}>
              {DND_END_OPTIONS.map((t) => (
                <Pill
                  key={t}
                  text={t}
                  active={progress.dndEnd === t}
                  onPress={() => updateDndWindow({ dndEnd: t })}
                  style={{ minWidth: 68, minHeight: 34 }}
                />
              ))}
            </View>
          </View>
        </Sheet>
      )}

      {pickingTheme && (
        <Sheet onClose={() => setPickingTheme(false)}>
          <View style={spread}>
            <Label size={16} weight="700">外观模式</Label>
            <Pill text="关闭" onPress={() => setPickingTheme(false)} />
          </View>
          <View style={{ gap: 8 }}>
            {THEME_OPTIONS.map((opt) => {
              const selected = opt.id === progress.theme;
              return (
                <Tap
                  key={opt.id}
                  selected={selected}
                  onPress={() => selectTheme(opt)}
                  style={{
                    ...spread,
                    gap: 12,
                    padding: 14,
                    borderRadius: 14,
                    backgroundColor: theme.surface,
                    borderWidth: 1.5,
                    borderColor: selected ? theme.accent : theme.border,
                  }}>
                  <View style={[grow, { gap: 3 }]}>
                    <Label size={15} weight="700">{opt.title}</Label>
                    <Label size={12} tone="muted">{opt.desc}</Label>
                  </View>
                  {selected && (
                    <View style={{ ...center, width: 22, height: 22, borderRadius: 11, backgroundColor: theme.accent }}>
                      <Icon name="check" size={13} color={theme.accentText} />
                    </View>
                  )}
                </Tap>
              );
            })}
          </View>
        </Sheet>
      )}
    </>
  );
}
