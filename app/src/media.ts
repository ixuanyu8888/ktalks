import {
  getRecordingPermissionsAsync, RecordingPresets, requestRecordingPermissionsAsync,
  setAudioModeAsync, useAudioPlayer, useAudioRecorder, useAudioRecorderState, type AudioSource,
} from 'expo-audio';
import { requireOptionalNativeModule } from 'expo';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { api, resolveAudioUrl, type ApiFriend } from './api';

type SpeechModule = {
  requestPermission(): Promise<boolean>;
  transcribe(uri: string): Promise<string | null>;
  cancel(): Promise<void>;
};

const speech = Platform.OS === 'ios' ? requireOptionalNativeModule<SpeechModule>('KtalkSpeech') : null;

export async function preparePermissions() {
  const { granted } = await requestRecordingPermissionsAsync();
  return granted;
}

export async function readAudioBase64(uri: string): Promise<string | null> {
  try {
    const response = await fetch(uri);
    const blob = await response.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result !== 'string') {
          resolve(null);
          return;
        }
        const commaIdx = reader.result.indexOf(',');
        resolve(commaIdx >= 0 ? reader.result.slice(commaIdx + 1) : reader.result);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function normalizeMetering(db?: number): number {
  if (typeof db !== 'number' || !Number.isFinite(db)) return 0.16;
  return Math.min(1, Math.max(0.08, (db + 55) / 55));
}

const ttsUrlCache = new Map<string, string>();

type SpeechPerson = Partial<Pick<ApiFriend, 'id' | 'accent' | 'gender' | 'voicePreset'>>;

export type SpeechPlayOptions = {
  text: string;
  audioUrl?: string | null;
  localUri?: string | null;
  person?: SpeechPerson | null;
  rate?: number;
  toggle?: boolean;
  startAt?: number;
  callbacks?: { onFailure?: () => void; onStart?: () => void; background?: boolean };
};

export function audioSourceFor(
  audioUrl?: string | null,
  localUri?: string | null,
): AudioSource | undefined {
  if (localUri) return { uri: localUri };
  const remote = resolveAudioUrl(audioUrl);
  if (remote) return { uri: remote };
  return undefined;
}

function ttsCacheKey(text: string, person?: SpeechPerson | null): string {
  return [
    person?.id ?? '',
    person?.voicePreset ?? '',
    person?.accent ?? '',
    person?.gender ?? '',
    text.trim(),
  ].join(':');
}

export function useMedia() {
  const player = useAudioPlayer(null, { updateInterval: 160 });
  const [key, setKey] = useState<string | null>(null);
  const current = useRef<string | null>(null);
  const muted = useRef(0);
  const backgroundRef = useRef(false);
  const playbackWatch = useRef<(() => void) | null>(null);
  const clearPlaybackWatch = useCallback(() => {
    playbackWatch.current?.();
    playbackWatch.current = null;
  }, []);
  useEffect(() => clearPlaybackWatch, [clearPlaybackWatch]);

  const stop = useCallback(() => {
    muted.current++;
    backgroundRef.current = false;
    clearPlaybackWatch();
    player.pause();
    current.current = null;
    setKey(null);
  }, [clearPlaybackWatch, player]);

  const play = useCallback((
    id: string,
    asset: AudioSource | undefined,
    rate = 1,
    toggle = true,
    startAt = 0,
    callbacks?: { onFailure?: () => void; onStart?: () => void; background?: boolean },
  ) => {
    if (!asset) {
      callbacks?.onFailure?.();
      return;
    }
    const background = Boolean(callbacks?.background);
    clearPlaybackWatch();
    if (current.current === id && toggle && player.playing) {
      muted.current++;
      player.pause();
      return;
    }
    const operation = ++muted.current;
    backgroundRef.current = background;
    const fail = () => {
      if (operation !== muted.current) return;
      stop();
      callbacks?.onFailure?.();
    };
    void (async () => {
      try {
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: false,
          shouldPlayInBackground: background,
        });
        if (operation !== muted.current) return;
        if (current.current !== id) {
          player.pause();
          player.replace(asset);
          current.current = id;
          setKey(id);
          if (startAt > 0) await player.seekTo(startAt);
        } else if (player.duration > 0 && player.currentTime >= player.duration - 0.15) {
          await player.seekTo(0);
        }
        if (operation !== muted.current) return;
        player.shouldCorrectPitch = true;
        player.setPlaybackRate(rate);
        if (callbacks?.onFailure || callbacks?.onStart) {
          let started = false;
          const timer = setTimeout(fail, 2500);
          const subscription = player.addListener('playbackStatusUpdate', (status) => {
            if (operation !== muted.current) return;
            if (status.error) {
              fail();
              return;
            }
            if (status.playing && !started) {
              started = true;
              clearTimeout(timer);
              callbacks.onStart?.();
            }
            if (status.didJustFinish) clearPlaybackWatch();
          });
          playbackWatch.current = () => {
            clearTimeout(timer);
            subscription.remove();
          };
        }
        player.play();
      } catch {
        fail();
      }
    })();
  }, [clearPlaybackWatch, player, stop]);

  const playSpeech = useCallback((id: string, opts: SpeechPlayOptions) => {
    const rate = opts.rate ?? 1;
    const toggle = opts.toggle ?? true;
    const startAt = opts.startAt ?? 0;
    const clean = opts.text.trim();
    const cacheKey = clean ? ttsCacheKey(clean, opts.person) : '';
    const direct = audioSourceFor(opts.audioUrl ?? (cacheKey ? ttsUrlCache.get(cacheKey) : undefined), opts.localUri);
    if (direct) {
      play(id, direct, rate, toggle, startAt, opts.callbacks);
      return;
    }
    if (current.current === id && toggle && player.playing) {
      muted.current++;
      player.pause();
      return;
    }
    if (!clean) {
      opts.callbacks?.onFailure?.();
      return;
    }
    const operation = ++muted.current;
    void api.synthesizeTts({
      text: clean,
      friendId: opts.person?.id,
      voicePreset: opts.person?.voicePreset,
      accent: opts.person?.accent,
      gender: opts.person?.gender,
      speechRate: rate,
    }).then((res) => {
      if (operation !== muted.current) return;
      if (res.audioUrl && cacheKey) {
        ttsUrlCache.set(cacheKey, res.audioUrl);
      }
      const remote = audioSourceFor(res.audioUrl);
      if (remote) {
        play(id, remote, rate, false, startAt, opts.callbacks);
      } else {
        opts.callbacks?.onFailure?.();
      }
    }).catch(() => {
      if (operation === muted.current) {
        opts.callbacks?.onFailure?.();
      }
    });
  }, [play, player]);

  const changeRate = useCallback((rate: number) => {
    player.setPlaybackRate(rate);
  }, [player]);

  const seekTo = useCallback(async (seconds: number) => {
    try {
      await player.seekTo(Math.max(0, seconds));
    } catch {
      // ignore seek error when player is unready
    }
  }, [player]);

  const isBackgroundPlayback = useCallback(() => backgroundRef.current, []);

  return { player, key, play, playSpeech, stop, changeRate, seekTo, isBackgroundPlayback };
}

type Recording = { uri: string; seconds: number; transcript: string | null; audioBase64?: string | null };
type RecordFailure = 'denied' | 'short' | 'failed';

export function useHoldRecorder(
  onRecorded: (data: Recording) => void | Promise<void>,
  onFailure: (reason: RecordFailure) => void,
  stopPlayback: () => void,
  transcribe = true,
) {
  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: true,
    directory: transcribe ? 'document' : 'cache',
  });
  const status = useAudioRecorderState(recorder, 100);
  const preparing = useRef<Promise<boolean> | null>(null);
  const held = useRef(false);
  const alive = useRef(false);
  const busyRef = useRef(false);
  const permissionGrantedRef = useRef(false);
  const [busy, setBusy] = useState(false);

  useFocusEffect(useCallback(() => {
    alive.current = true;
    void getRecordingPermissionsAsync().then((perm) => {
      if (alive.current) permissionGrantedRef.current = perm.granted;
    }).catch(() => undefined);
    return () => {
      alive.current = false;
      held.current = false;
      void speech?.cancel().catch(() => undefined);
      if (recorder.isRecording) void recorder.stop().catch(() => undefined)
        .finally(() => setAudioModeAsync({ allowsRecording: false }).catch(() => undefined));
    };
  }, [recorder]));

  async function begin() {
    if (busyRef.current || preparing.current) return;
    held.current = true;
    stopPlayback();
    const task = (async () => {
      try {
        let granted = permissionGrantedRef.current;
        if (!granted) {
          const current = await getRecordingPermissionsAsync();
          granted = current.granted || (current.canAskAgain && await preparePermissions());
          if (alive.current) permissionGrantedRef.current = granted;
        }
        if (!alive.current) return false;
        if (!granted) { onFailure('denied'); return false; }
        if (!held.current) return false;
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        if (!alive.current || !held.current) return false;
        await recorder.prepareToRecordAsync();
        if (!alive.current || !held.current) {
          await recorder.stop().catch(() => undefined);
          return false;
        }
        recorder.record({ forDuration: 60 });
        if (Platform.OS !== 'web') {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
        }
        return true;
      } catch {
        if (alive.current) onFailure('failed');
        return false;
      }
    })();
    preparing.current = task;
    await task;
  }

  async function cancel() {
    held.current = false;
    const task = preparing.current;
    preparing.current = null;
    try {
      if (task) await task.catch(() => false);
      if (recorder.isRecording) await recorder.stop().catch(() => undefined);
    } finally {
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
    }
  }

  async function end() {
    held.current = false;
    const task = preparing.current;
    preparing.current = null;
    if (!task) return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (!await task || !alive.current) return;
      const milliseconds = recorder.getStatus().durationMillis;
      if (recorder.isRecording) await recorder.stop();
      const uri = recorder.uri;
      await setAudioModeAsync({ allowsRecording: false });
      if (!alive.current) return;
      if (!uri || milliseconds < 450) { onFailure('short'); return; }
      let transcript: string | null = null;
      if (transcribe && speech && await speech.requestPermission().catch(() => false) && alive.current) {
        transcript = await speech.transcribe(uri).catch(() => null);
      }
      let audioBase64: string | null = null;
      if (transcribe && !transcript?.trim() && alive.current) {
        audioBase64 = await readAudioBase64(uri);
      }
      if (alive.current) {
        await onRecorded({
          uri,
          seconds: Math.max(1, Math.round(milliseconds / 1000)),
          transcript,
          audioBase64,
        });
      }
    } catch {
      if (alive.current) onFailure('failed');
    } finally {
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }

  return {
    begin,
    end,
    cancel,
    busy,
    recording: status.isRecording,
    durationMs: status.durationMillis ?? 0,
    metering: normalizeMetering(status.metering),
  };
}
