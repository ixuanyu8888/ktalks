import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { navigationRef, type Routes } from './src/navigation';
import { SessionProvider, useSession } from './src/session';
import { Chat } from './src/screens/chat';
import { Home } from './src/screens/home';
import { Login } from './src/screens/login';
import { Onboarding } from './src/screens/onboarding';
import { Article, Reading } from './src/screens/reading';
import { Notes, Sentences, Words } from './src/screens/study';
import { darkTheme } from './src/theme/tokens';
import { Avatar, Dot, grow, Label, row, spread, Tap } from './src/ui';

const Stack = createNativeStackNavigator<Routes>();
function Client() {
  const { dark, theme, loaded, progress, toast, incomingBanner, dismissBanner } = useSession();
  const insets = useSafeAreaInsets();
  const [currentRoute, setCurrentRoute] = useState<string | null>(null);
  const initialRoute: keyof Routes = progress.profile ? 'Home' : 'Onboarding';
  const activeRoute = currentRoute ?? initialRoute;
  const isOnboarding = loaded && activeRoute === 'Onboarding';
  const forceDarkChrome = !loaded || isOnboarding;
  const chromeDark = forceDarkChrome || dark;
  const chromeBg = !loaded ? '#000000' : isOnboarding ? darkTheme.bg : theme.bg;
  const chromeTheme = forceDarkChrome ? darkTheme : theme;
  const base = chromeDark ? DarkTheme : DefaultTheme;
  const bannerTop = insets.top > 0 ? insets.top + 8 : 14;
  const toastTop = insets.top > 0 ? insets.top + 10 : 17;

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(chromeBg).catch(() => undefined);
  }, [chromeBg]);

  const syncRoute = useCallback(() => {
    setCurrentRoute(navigationRef.getCurrentRoute()?.name ?? null);
  }, []);

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: chromeBg }}>
      <StatusBar style={chromeDark ? 'light' : 'dark'} />
      {loaded && <NavigationContainer
        ref={navigationRef}
        onReady={syncRoute}
        onStateChange={syncRoute}
        theme={{
          ...base,
          colors: {
            ...base.colors,
            background: isOnboarding ? darkTheme.bg : theme.bg,
            card: isOnboarding ? darkTheme.bg : theme.bg,
            text: chromeTheme.text,
            border: chromeTheme.border,
            primary: chromeTheme.accent,
            notification: chromeTheme.accent,
          },
        }}>
        <Stack.Navigator
          initialRouteName={initialRoute}
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: theme.bg },
            statusBarStyle: dark ? 'light' : 'dark',
            animation: 'slide_from_right',
          }}>
          <Stack.Screen
            name="Onboarding"
            component={Onboarding}
            options={{
              animation: 'none',
              gestureEnabled: false,
              contentStyle: { backgroundColor: darkTheme.bg },
              statusBarStyle: 'light',
            }}
          />
          <Stack.Screen name="Login" component={Login} />
          <Stack.Screen name="Home" component={Home} />
          <Stack.Screen name="Chat" component={Chat} getId={({ params }) => params.id} />
          <Stack.Screen name="Words" component={Words} />
          <Stack.Screen name="Sentences" component={Sentences} />
          <Stack.Screen name="Reading" component={Reading} />
          <Stack.Screen name="Article" component={Article} />
          <Stack.Screen name="Notes" component={Notes} />
        </Stack.Navigator>
      </NavigationContainer>}
      {!!incomingBanner && <Tap
        label={`来自 ${incomingBanner.name} 的新消息`}
        onPress={() => {
          const friendId = incomingBanner.friendId;
          dismissBanner();
          if (navigationRef.isReady()) {
            navigationRef.navigate('Chat', { id: friendId, entry: '对话' });
          }
        }}
        style={{
          position: 'absolute',
          top: bannerTop,
          left: insets.left + 14,
          right: insets.right + 14,
          backgroundColor: chromeTheme.glassDark,
          borderWidth: 1,
          borderColor: 'rgba(255, 255, 255, 0.12)',
          borderRadius: 18,
          paddingVertical: 11,
          paddingHorizontal: 13,
          shadowColor: '#000000',
          shadowOpacity: 0.24,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 6 },
          elevation: 6,
          zIndex: 20,
        }}>
        <View style={[row, { gap: 11 }]}>
          <Avatar avatarId={incomingBanner.friendId} initial={incomingBanner.initial} size={36} />
          <View style={[grow, { gap: 2 }]}>
            <View style={[spread, { gap: 8 }]}>
              <Label size={13.5} weight="700" lines={1} style={{ color: chromeTheme.glassDarkText, flexShrink: 1 }}>
                {incomingBanner.name} · {incomingBanner.roleLabel}
              </Label>
              <View style={[row, { gap: 5 }]}>
                <Label size={11} style={{ color: chromeTheme.glassDarkText, opacity: 0.65 }}>刚刚</Label>
                <Dot size={7} />
              </View>
            </View>
            <Label size={12.5} lines={1} style={{ color: chromeTheme.glassDarkText, opacity: 0.85 }}>
              {incomingBanner.durationSec ? `[语音 ${incomingBanner.durationSec}″] ` : ''}{incomingBanner.preview}
            </Label>
            {!!incomingBanner.previewZh && (
              <Label size={11} lines={1} style={{ color: chromeTheme.accent, marginTop: 1 }}>
                {incomingBanner.previewZh}
              </Label>
            )}
          </View>
        </View>
      </Tap>}
      {!!toast && !incomingBanner && <View pointerEvents="none" accessibilityLiveRegion="polite" style={{ position: 'absolute', top: toastTop,
        alignSelf: 'center', maxWidth: '90%', backgroundColor: chromeTheme.glassDark, borderRadius: 999, paddingVertical: 10,
        paddingHorizontal: 15, gap: 8, ...row, zIndex: 10 }}>
        <Dot /><Label size={12.5} weight="600" style={{ color: chromeTheme.glassDarkText, flexShrink: 1 }}>{toast}</Label>
      </View>}
    </SafeAreaView>
  );
}
export default function App() {
  return <SafeAreaProvider><SessionProvider><Client /></SessionProvider></SafeAreaProvider>;
}
