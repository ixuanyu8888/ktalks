import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { api } from './api';
import { avatarAssets } from './avatars';
import type { NoteStatus } from './progress';
import { useSession } from './session';

const paths = {
  chat: 'M21 11.5a8.4 8.4 0 0 1-8.5 8.5 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 12 3h.5a8.5 8.5 0 0 1 8.5 8.5Z',
  contacts: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87m-3-12a4 4 0 0 1 0 7.75',
  person: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2',
  words: 'M4 6a2 2 0 0 1 2-2h11M5.5 8h13a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM8 13h8m-8 3h5',
  sentences: 'M7 4h10a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4h-7l-5.5 3v-3.9A4 4 0 0 1 3 14V8a4 4 0 0 1 4-4Zm.5 5.5h9m-9 4h6',
  reading: 'M12 6C10.8 4.7 9.3 4 7.5 4H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h2.5c1.8 0 3.3.7 4.5 2 1.2-1.3 2.7-2 4.5-2H19a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2.5c-1.8 0-3.3.7-4.5 2Zm0 0v15M6.5 9H8m-1.5 4H8m8-4h1.5M16 13h1.5',
  notes: 'M8 3.5h9a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H8a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3Zm1 0v17m3.5-12h3m-3 4h3',
  back: 'm15 18-6-6 6-6', next: 'm9 18 6-6-6-6', check: 'm20 6-11 11-5-5',
  down: 'm6 9 6 6 6-6', up: 'm6 15 6-6 6 6',
  play: 'M6 4 20 12 6 20Z', pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  forward: 'm5 4 12 8-12 8zM19 4h2v16h-2z', backward: 'm19 4-12 8 12 8zM3 4h2v16H3z',
  mic: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3ZM19 10v2a7 7 0 0 1-14 0v-2M12 19v3',
  keyboard: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 4h.1m4 0h.1m4 0h.1m4 0h.1M7 16h10',
  headphones: 'M3 18v-6a9 9 0 0 1 18 0v6m0 1a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z',
  close: 'M18 6 6 18M6 6l12 12',
  sparkle: 'm12 3 1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9Z',
};
export type IconName = keyof typeof paths;
const solid = ['play', 'pause', 'forward', 'backward'];
export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color?: string }) {
  const { theme } = useSession();
  const ink = color ?? theme.text;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={ink} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <Path d={paths[name]} {...(solid.includes(name) ? { fill: ink, strokeWidth: 0 } : {})} />
      {name === 'contacts' && <Circle cx={9} cy={7} r={4} />}
      {name === 'person' && <Circle cx={12} cy={7} r={4} />}
    </Svg>
  );
}
type Tone = 'ink' | 'dim' | 'muted' | 'accent' | 'inverted' | 'yellow';
export function Label({ children, size = 14, weight = '400', tone = 'ink', style, lines, onPress }: {
  children: ReactNode; size?: number; weight?: TextStyle['fontWeight']; tone?: Tone; style?: StyleProp<TextStyle>;
  lines?: number; onPress?: () => void;
}) {
  const { theme } = useSession();
  const color = { ink: theme.text, dim: theme.text2, muted: theme.text3, accent: theme.accentForeground, inverted: theme.bg, yellow: theme.yellowText }[tone];
  return <Text onPress={onPress} numberOfLines={lines} style={[{ color, fontSize: size, fontWeight: weight }, style]}>{children}</Text>;
}
export const row: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
export const spread: ViewStyle = { ...row, justifyContent: 'space-between' };
export const center: ViewStyle = { alignItems: 'center', justifyContent: 'center' };
export const grow: ViewStyle = { flex: 1, minWidth: 0 };

export function Tap({ children, onPress, onLongPress, style, label, disabled, selected, expanded }: {
  children: ReactNode; onPress?: () => void; onLongPress?: () => void; style?: StyleProp<ViewStyle>; label?: string; disabled?: boolean; selected?: boolean; expanded?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, selected, expanded }}
    disabled={disabled} onPress={onPress} onLongPress={onLongPress} delayLongPress={320}
    style={({ pressed }) => [style, pressed && { opacity: 0.72 }, disabled && { opacity: 0.45 }]}>
    {children}
  </Pressable>;
}

export function Avatar({ avatarId, initial, icon, eva, accent = false, size = 46 }: {
  avatarId?: string; initial?: string; icon?: IconName; eva?: boolean; accent?: boolean; size?: number;
}) {
  const { theme } = useSession();
  const photo = !icon && avatarId ? avatarAssets[avatarId] : undefined;
  return <View style={{ ...center, width: size, height: size, borderRadius: size / 2, backgroundColor: accent ? theme.accentTint : theme.avBg,
    borderColor: eva ? theme.accent : theme.avBorder, borderWidth: eva ? 2 : 1, flexShrink: 0, overflow: 'hidden' }}>
    {icon ? <Icon name={icon} size={20} color={accent ? theme.accentForeground : theme.avInk} />
      : photo ? <Image source={photo} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
      : <Label size={size < 40 ? 13 : 17} weight="700">{initial}</Label>}
  </View>;
}
export function Dot({ size = 7 }: { size?: number }) {
  const { theme } = useSession();
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: theme.accent }} />;
}
export function Tag({ text }: { text: string }) {
  const { theme } = useSession();
  return <View style={{ ...center, height: 18, paddingHorizontal: 6, borderRadius: 5, backgroundColor: theme.surface }}>
    <Label size={10.5} weight="600" tone="dim">{text}</Label>
  </View>;
}
export function Badge({ status, voiceMastered }: { status?: NoteStatus; voiceMastered?: boolean }) {
  const { theme } = useSession();
  const isVoice = Boolean(voiceMastered);
  const isWarmup = !isVoice && status === 'mastered';
  const isReserve = !isVoice && status === 'learning';
  const bg = isVoice ? theme.accent : isReserve ? theme.yellowBg : isWarmup ? theme.surface : theme.surface2;
  const fg = isVoice ? theme.accentText : isReserve ? theme.yellowText : isWarmup ? theme.text : theme.text2;
  return <View style={{ ...row, ...center, gap: 3, height: 22, paddingHorizontal: 9, borderRadius: 11,
    backgroundColor: bg, borderWidth: isWarmup ? 1 : 0, borderColor: theme.borderStrong }}>
    {isVoice && <Icon name="mic" size={11} color={fg} />}
    <Label size={11} weight="700" style={{ color: fg }}>
      {isVoice ? '开口掌握' : isWarmup ? '已热身' : isReserve ? '储备中' : '未学'}
    </Label>
  </View>;
}
export function Pill({ text, onPress, active, mode = 'surface', style, icon, disabled }: {
  text: string; onPress?: () => void; active?: boolean; mode?: 'surface' | 'inverse'; style?: StyleProp<ViewStyle>; icon?: IconName; disabled?: boolean;
}) {
  const { theme } = useSession();
  const inverse = mode === 'inverse';
  const color = active ? theme.accentText : inverse ? theme.bg : theme.text;
  const contents = <>{icon && <Icon name={icon} color={color} size={12} />}<Label size={12} weight="600" style={{ color }}>{text}</Label></>;
  const shape: StyleProp<ViewStyle> = [{ ...row, justifyContent: 'center', gap: 4, minHeight: 28, paddingHorizontal: 10,
    borderRadius: 999, borderWidth: 1, borderColor: active ? theme.accent : inverse ? theme.text : theme.borderStrong,
    backgroundColor: active ? theme.accent : inverse ? theme.text : theme.surface, flexShrink: 0 }, style];
  return onPress ? <Tap onPress={onPress} style={shape} selected={active} disabled={disabled}>{contents}</Tap> : <View style={shape}>{contents}</View>;
}
export function Button({ text, onPress, primary = true, style, disabled }: {
  text: string; onPress: () => void; primary?: boolean; style?: StyleProp<ViewStyle>; disabled?: boolean;
}) {
  const { theme } = useSession();
  return <Tap onPress={onPress} disabled={disabled} style={[{ ...center, minHeight: primary ? 48 : 46, borderRadius: 999,
    paddingHorizontal: 13, backgroundColor: primary ? theme.accent : theme.surface, borderWidth: primary ? 0 : 1,
    borderColor: theme.borderStrong }, style]}>
    <Label size={15} weight="700" style={{ color: primary ? theme.accentText : theme.text, textAlign: 'center' }}>{text}</Label>
  </Tap>;
}
export function IconButton({ icon, onPress, label, size = 32, mode = 'plain', active }: {
  icon: IconName; onPress: () => void; label: string; size?: number; mode?: 'plain' | 'inverse' | 'lime' | 'glass'; active?: boolean;
}) {
  const { theme } = useSession();
  const lime = active || mode === 'lime';
  const bg = lime ? theme.accent : mode === 'inverse' ? theme.text : mode === 'glass' ? '#414145' : theme.surface;
  const ink = lime ? theme.accentText : mode === 'inverse' ? theme.bg : mode === 'glass' ? '#FFFFFF' : theme.text;
  return <Tap onPress={onPress} label={label} style={{ ...center, width: size, height: size, borderRadius: size / 2,
    borderWidth: mode === 'plain' && !lime ? 1 : 0, borderColor: theme.borderStrong, backgroundColor: bg, flexShrink: 0 }}>
    <Icon name={icon} size={icon === 'play' || icon === 'pause' ? size >= 40 ? 16 : 13 : size >= 37 ? 17 : 15} color={ink} />
  </Tap>;
}
export function Header({ title, titleNode, right, back = '对话', backIconOnly = false, onBack }: {
  title?: string; titleNode?: ReactNode; right?: ReactNode; back?: string; backIconOnly?: boolean; onBack: () => void;
}) {
  const { theme } = useSession();
  return <View style={[{ ...spread, height: 44, paddingHorizontal: 14, gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.borderStrong },
    backIconOnly && { justifyContent: 'flex-start', paddingLeft: 6, gap: 0 }]}>
    <Tap onPress={onBack} label={'返回' + back} style={backIconOnly
      ? { ...center, width: 44, height: 44, flexShrink: 0 }
      : { ...row, minHeight: 44, paddingRight: 4 }}>
      <Icon name="back" size={20} />{!backIconOnly && <Label size={15} weight="500">{back}</Label>}
    </Tap>
    {titleNode ?? <Label size={17} weight="600" lines={1}>{title}</Label>}
    {right ?? (!backIconOnly && <View style={{ width: 44 }} />)}
  </View>;
}
export function Filters({ values }: { values: { text: string; active: boolean; onPress: () => void }[] }) {
  const { theme } = useSession();
  return <View style={{ height: 44, flexShrink: 0 }}>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, alignItems: 'center' }}>
      {values.map(value => <Tap key={value.text} selected={value.active} onPress={value.onPress}
        style={{ ...center, borderRadius: 99, borderWidth: 1, borderColor: value.active ? theme.text : theme.border,
          backgroundColor: value.active ? theme.text : theme.surface, height: 30, paddingHorizontal: 12 }}>
        <Label size={12} weight="600" tone={value.active ? 'inverted' : 'dim'}>{value.text}</Label>
      </Tap>)}
    </ScrollView>
  </View>;
}
export function ProgressLine({ value, height = 3 }: { value: number; height?: number }) {
  const { theme } = useSession();
  return <View style={{ backgroundColor: theme.surface2, height, overflow: 'hidden', borderRadius: height / 2 }}>
    <View style={{ height, width: `${Math.min(100, Math.max(0, value * 100))}%`, backgroundColor: theme.accent, borderRadius: height / 2 }} />
  </View>;
}
const heights = [6, 12, 17, 9, 18, 13, 7, 16, 12, 8, 11];
export function Wave({ playing, tone = 'muted' }: { playing: boolean; tone?: 'muted' | 'accent' }) {
  const { theme } = useSession();
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    pulse.setValue(0);
    if (!playing) return;
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 390, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 390, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    animation.start();
    return () => { animation.stop(); };
  }, [playing, pulse]);
  return <View accessibilityElementsHidden style={{ ...row, gap: 3, height: 22 }}>
    {heights.map((height, index) => <Animated.View key={index} style={{ width: 2.5, height, borderRadius: 2,
      backgroundColor: playing || tone === 'accent' ? theme.accent : theme.text3,
      transform: [{ scaleY: playing ? pulse.interpolate({ inputRange: [0, 1], outputRange: index % 2 ? [0.4, 1.25] : [1.22, 0.42] }) : 1 }] }} />)}
  </View>;
}
export function Panel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { theme } = useSession();
  return <View style={[{ backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1, borderRadius: 16, padding: 14, gap: 9 }, style]}>{children}</View>;
}
export function Sheet({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const { theme } = useSession();
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#00000072' }}>
      <Pressable accessibilityLabel="关闭弹层" onPress={onClose} style={{ flex: 1 }} />
      <View style={{ padding: 18, paddingBottom: 36, gap: 12, backgroundColor: theme.bg, borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: '88%' }}>
        {children}
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}
export function ChunkText({ text, phrases, size = 15.5, onChunk, allowAnyWord = false }: {
  text: string; phrases: string[]; size?: number; onChunk?: (phrase: string) => void; allowAnyWord?: boolean;
}) {
  const { progress, theme, chunksByForm } = useSession();
  const variantToCanonical = new Map<string, string>();
  const candidateSet = new Set<string>();
  for (const phrase of phrases) {
    const clean = phrase.trim();
    if (!clean) continue;
    const canonical = clean.toLowerCase();
    candidateSet.add(clean);
    variantToCanonical.set(canonical, canonical);
    const meta = chunksByForm[canonical];
    if (meta?.variants?.length) {
      for (const variant of meta.variants) {
        const vClean = variant.trim();
        if (!vClean || vClean.length < 3) continue;
        const vLower = vClean.toLowerCase();
        candidateSet.add(vClean);
        if (!variantToCanonical.has(vLower)) {
          variantToCanonical.set(vLower, canonical);
        }
      }
    }
  }
  const candidates = [...candidateSet].sort((a, b) => b.length - a.length);
  const renderPlainSegment = (segment: string, keyPrefix: string) => {
    if (!allowAnyWord || !onChunk) return segment;
    const tokens = segment.split(/([A-Za-z][A-Za-z'-]*)/g);
    return tokens.map((token, idx) => {
      if (idx % 2 === 1 && token.replace(/[^A-Za-z]/g, '').length >= 3) {
        return <Text key={`${keyPrefix}-${idx}`} onPress={() => onChunk(token.toLowerCase())}>{token}</Text>;
      }
      return token;
    });
  };
  if (!candidates.length) {
    return <Label size={size} style={{ lineHeight: size * 1.72 }}>{renderPlainSegment(text, 'plain')}</Label>;
  }
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp('\\b(' + candidates.map(escape).join('|') + ')\\b', 'gi'));
  return <Label size={size} style={{ lineHeight: size * 1.72 }}>
    {parts.map((part, index) => {
      if (index % 2 === 0) return renderPlainSegment(part, `seg-${index}`);
      const matchedKey = part.toLowerCase();
      const canonicalKey = variantToCanonical.get(matchedKey) ?? matchedKey;
      const note = progress.notes[canonicalKey] ?? progress.notes[matchedKey];
      const status = note?.status;
      const isVoice = Boolean(note?.voiceMastered);
      const isWarmup = !isVoice && status === 'mastered';
      return <Text key={index} onPress={onChunk ? () => onChunk(canonicalKey) : undefined} accessibilityRole={onChunk ? 'button' : undefined}
        style={{ backgroundColor: isVoice ? theme.accent : isWarmup ? theme.accentTint : status === 'learning' ? theme.yellowBg : undefined,
          color: isVoice ? theme.accentText : status === 'learning' ? theme.yellowText : theme.text,
          fontWeight: isVoice || isWarmup ? '600' : '400', textDecorationLine: isVoice ? 'none' : 'underline',
          textDecorationStyle: status === 'learning' ? 'solid' : 'dashed' }}>{part}</Text>;
    })}
  </Label>;
}
export function ChunkSheet({ phrase, onClose, onCollect }: {
  phrase: string;
  onClose: () => void;
  onCollect?: (phrase: string) => void;
}) {
  const { progress, media, chunksByForm, registerChunks } = useSession();
  const key = phrase.toLowerCase();
  const item = chunksByForm[key];
  const canonicalKey = (item?.canonicalForm ?? phrase).toLowerCase();
  const note = progress.notes[canonicalKey] ?? progress.notes[key];
  const isSaved = note?.practiceQueueKind === 'WORD';
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (item) {
      setFailed(false);
      return;
    }
    let active = true;
    setFailed(false);
    void api.lookupChunk(phrase).then((res) => {
      if (active) registerChunks([res.chunk]);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [item, phrase, registerChunks]);

  const handleCollect = () => {
    if (onCollect) {
      onCollect(item?.canonicalForm ?? phrase);
    }
  };

  if (!item) {
    return <Sheet onClose={onClose}>
      <View style={[spread, { gap: 8 }]}>
        <Label size={18} weight="700" style={grow}>{phrase}</Label>
        <Badge status={note?.status} voiceMastered={note?.voiceMastered} />
      </View>
      <Label tone="muted" size={13}>
        {failed ? '暂时没能查到该表达的完整释义' : '正在查询音标与地道释义…'}
      </Label>
      <View style={[row, { gap: 10 }]}>
        {onCollect && !isSaved ? (
          <>
            <Button primary={false} text="关闭" style={grow} onPress={onClose} />
            <Button text="+ 加入每日单词" style={grow} onPress={handleCollect} />
          </>
        ) : (
          <Button text={isSaved ? '已加入每日单词' : '关闭'} style={grow} onPress={onClose} />
        )}
      </View>
    </Sheet>;
  }
  return <Sheet onClose={onClose}>
    <View style={[spread, { gap: 8 }]}>
      <Label size={18} weight="700" style={grow}>{item.canonicalForm}</Label>
      <Badge status={note?.status} voiceMastered={note?.voiceMastered} />
    </View>
    <Label tone="muted" size={13}>{item.ipa}{item.stress ? ' · 重音：' + item.stress : ''}</Label>
    <Label size={15.5} weight="600">{item.zh}</Label>
    {item.exampleEn && <Panel>
      <Label size={13.5}>{item.exampleEn}</Label>
      {item.exampleZh && <Label size={12} tone="dim">{item.exampleZh}</Label>}
    </Panel>}
    <View style={[row, { gap: 10 }]}>
      <Button primary={false} text="听发音" style={grow} onPress={() => playChunk(media, item.canonicalForm, 0.9, item.audioUrl)} />
      {onCollect && !isSaved ? (
        <Button text="+ 加入每日单词" style={grow} onPress={handleCollect} />
      ) : (
        <Button text={isSaved ? '已加入每日单词' : '知道了'} style={grow} onPress={onClose} />
      )}
    </View>
  </Sheet>;
}
export function playChunk(
  media: ReturnType<typeof useSession>['media'],
  phrase: string,
  rate = 0.9,
  audioUrl?: string | null,
) {
  media.playSpeech('chunk:' + phrase, { text: phrase, audioUrl, rate, toggle: false });
}
export function useAudioOnScreen() {
  const { media } = useSession();
  useFocusEffect(useCallback(() => media.stop, [media.stop]));
}
export function BrandLogo({ size = 42, borderColor = 'rgba(255, 255, 255, 0.16)' }: { size?: number; borderColor?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <Rect x={0.5} y={0.5} width={47} height={47} rx={12} fill="#141418" stroke={borderColor} strokeWidth={1} />
      <Rect x={14.5} y={11.5} width={5.2} height={25} rx={2.6} fill="#9BF221" />
      <Path
        d="M19.5 24 L31.2 12.6 C32.3 11.5 34.1 11.6 35.1 12.7 C36 13.8 35.9 15.4 34.8 16.5 L25.6 24 L35 31.8 C36.1 32.7 36.2 34.4 35.2 35.5 C34.2 36.5 32.5 36.6 31.4 35.6 L19.5 24 Z"
        fill="#9BF221"
      />
    </Svg>
  );
}
export function LevelBars({
  barsLit,
  activeColor,
  mutedColor,
  size = 20,
}: {
  barsLit: 1 | 2 | 3;
  activeColor: string;
  mutedColor: string;
  size?: number;
}) {
  const bars = [
    { x: 4, y: 13, h: 7, lit: barsLit >= 1 },
    { x: 10.5, y: 9, h: 11, lit: barsLit >= 2 },
    { x: 17, y: 4.5, h: 15.5, lit: barsLit >= 3 },
  ];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {bars.map((b, i) => (
        <Rect key={i} x={b.x} y={b.y} width={3.5} height={b.h} rx={1.75} fill={b.lit ? activeColor : mutedColor} />
      ))}
    </Svg>
  );
}
