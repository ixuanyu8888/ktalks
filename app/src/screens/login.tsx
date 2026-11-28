import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, DEMO_USER_ID } from '../api';
import type { Routes } from '../navigation';
import { useSession } from '../session';
import { BrandLogo, Button, Dot, grow, Header, Label, Panel, Pill, row } from '../ui';

export function Login({ navigation }: NativeStackScreenProps<Routes, 'Login'>) {
  const insets = useSafeAreaInsets();
  const { theme, authUserId, switchAccount, announce } = useSession();
  const [inviteCode, setInviteCode] = useState('KTALK2026');
  const [phone, setPhone] = useState('');
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleLogin() {
    if (busy) return;
    const code = inviteCode.trim();
    const tel = phone.trim();
    if (!code && !tel) {
      announce('请填写内测邀请码或手机号');
      return;
    }
    setBusy(true);
    try {
      const res = await api.login({
        ...(code ? { inviteCode: code } : {}),
        ...(tel ? { phone: tel } : {}),
        ...(nickname.trim() ? { nickname: nickname.trim() } : {}),
      });
      const onboarded = await switchAccount(res.userId ?? res.user.id, res.token);
      navigation.reset({
        index: 0,
        routes: [{ name: onboarded ? 'Home' : 'Onboarding' }],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '登录失败，请稍后重试';
      announce(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleDemoLogin() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.login({ inviteCode: 'KTALK2026' }).catch(() => null);
      const onboarded = await switchAccount(res?.userId ?? res?.user.id ?? DEMO_USER_ID, res?.token ?? null);
      navigation.reset({
        index: 0,
        routes: [{ name: onboarded ? 'Home' : 'Onboarding' }],
      });
    } catch {
      announce('暂时连不上服务器，请稍后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: theme.bg }}>
      <Header title="账号与内测登录" back="返回" onBack={() => navigation.goBack()} />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          flexGrow: 1,
          padding: 20,
          paddingBottom: Math.max(insets.bottom, 24),
          gap: 18,
        }}>
        <View style={{ alignItems: 'center', gap: 10, paddingTop: 12 }}>
          <BrandLogo size={58} />
          <Label size={22} weight="700" style={{ letterSpacing: -0.5 }}>开聊口语 · 内测通道</Label>
          <Label size={12.5} tone="muted" style={{ textAlign: 'center' }}>
            输入手机号或内测邀请码即可同步你的独立学习进度与生词笔记
          </Label>
        </View>

        <Panel style={{ gap: 12, padding: 16 }}>
          <View style={[row, { gap: 6 }]}>
            <Dot size={7} />
            <Label size={12} weight="600" tone="dim">
              当前账号：{authUserId === DEMO_USER_ID ? '默认内测体验账号' : authUserId}
            </Label>
          </View>

          <View style={{ gap: 6 }}>
            <Label size={12} weight="600" tone="muted">内测邀请码（体验可填 KTALK2026）</Label>
            <TextInput
              value={inviteCode}
              onChangeText={setInviteCode}
              placeholder="例如 KTALK2026"
              placeholderTextColor={theme.text3}
              autoCapitalize="characters"
              autoCorrect={false}
              style={{
                height: 44,
                paddingHorizontal: 13,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: theme.borderStrong,
                backgroundColor: theme.bg,
                color: theme.text,
                fontSize: 14.5,
              }}
            />
          </View>

          <View style={{ gap: 6 }}>
            <Label size={12} weight="600" tone="muted">手机号（可选，用于绑定独立账号）</Label>
            <TextInput
              value={phone}
              onChangeText={setPhone}
              placeholder="输入手机号"
              placeholderTextColor={theme.text3}
              keyboardType="phone-pad"
              style={{
                height: 44,
                paddingHorizontal: 13,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: theme.borderStrong,
                backgroundColor: theme.bg,
                color: theme.text,
                fontSize: 14.5,
              }}
            />
          </View>

          <View style={{ gap: 6 }}>
            <Label size={12} weight="600" tone="muted">昵称（新账号首次登录有效）</Label>
            <TextInput
              value={nickname}
              onChangeText={setNickname}
              placeholder="例如 Alex / 开聊学员"
              placeholderTextColor={theme.text3}
              maxLength={24}
              style={{
                height: 44,
                paddingHorizontal: 13,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: theme.borderStrong,
                backgroundColor: theme.bg,
                color: theme.text,
                fontSize: 14.5,
              }}
            />
          </View>

          <Button
            text={busy ? '正在登录…' : '登录并同步学习记录'}
            disabled={busy}
            onPress={() => void handleLogin()}
          />
        </Panel>

        <View style={{ ...grow, justifyContent: 'flex-end', alignItems: 'center', gap: 10 }}>
          <Pill
            text="使用默认内测演示账号"
            disabled={busy}
            onPress={() => void handleDemoLogin()}
            style={{ paddingHorizontal: 16, minHeight: 36 }}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
