import '../global.css';

import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import { DialogProvider, useConfirm } from '../components/confirm';
import { useOpenMill } from '../components/lorry-flow/sync-ui';
import { SplashOverlay, splashBackground, StartupReadyContext } from '../components/SplashOverlay';
import { FONT_FILES } from '../components/text';
import { ToastHost } from '../components/toast';
import { AppLockProvider } from '../lib/app-lock';
import { restartIntoUpdate, useAppUpdates } from '../lib/app-updates';
import { useT } from '../lib/i18n';
import { configureNotifications, NotificationProvider } from '../lib/notifications';
import { queryClient } from '../lib/query';
import { SessionProvider, useSession } from '../lib/session';
import { PreferencesProvider, usePreferences } from '../services/preferences';

// Defer heavy lock-screen tree (PeopleLock, PinPad, BrandMark) out of initial bundle evaluation
const LockScreen = lazy(() => import('../components/LockScreen').then((m) => ({ default: m.LockScreen })));

/**
 * Session, preferences, local mill DB preload and fonts all load in parallel while SplashOverlay
 * animates (it takes over from the native expo-splash-screen on its first frame).
 * `appReady` (app can show its first screen) and the overlay's own animation are separate
 * conditions; the overlay leaves only when both are done. Nothing here waits for the network.
 */
export default function RootLayout() {
  const dark = useColorScheme() === 'dark';
  const [appReady, setAppReady] = useState(false);
  const [millReady, setMillReady] = useState(false);
  const [splashDone, setSplashDone] = useState(false);
  const [splashBg] = useState(splashBackground);

  const handleAppReady = useCallback(() => setAppReady(true), []);
  const handleMillReady = useCallback(() => setMillReady(true), []);
  const handleSplashFinish = useCallback(() => setSplashDone(true), []);
  const startupCtx = useMemo(() => ({ reportMillReady: handleMillReady }), [handleMillReady]);

  // Configure foreground notifications after mount so it doesn't block frame 1
  useEffect(() => {
    configureNotifications();
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: !splashDone ? splashBg : dark ? '#17110D' : '#F8F4EE' }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <PreferencesProvider>
              <StartupReadyContext.Provider value={startupCtx}>
                {/* Pre-open local SQLite DB in parallel with fonts & prefs during splash animation */}
                <MillDbPreloader onReady={handleMillReady} />
                {/* sheets first: confirmations are sheets too (components/confirm.tsx) */}
                <BottomSheetModalProvider>
                  <DialogProvider>
                    <AppLockProvider>
                      <NotificationProvider>
                        <Routes millReady={millReady} onReady={handleAppReady} />
                      </NotificationProvider>
                      <Suspense fallback={null}>
                        <LockScreen />
                      </Suspense>
                      <UpdatePrompt />
                    </AppLockProvider>
                    <ToastHost />
                  </DialogProvider>
                </BottomSheetModalProvider>
              </StartupReadyContext.Provider>
            </PreferencesProvider>
          </SessionProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
      {/* Outside SafeAreaProvider so frame 0 matches native splash identically */}
      {!splashDone && <SplashOverlay ready={appReady} onFinish={handleSplashFinish} />}
    </GestureHandlerRootView>
  );
}

/** Opens the signed-in user's local SQLite mill DB during the splash animation (in parallel with fonts & prefs). */
function MillDbPreloader({ onReady }: { onReady: () => void }) {
  const ready = useOpenMill();
  useEffect(() => {
    if (ready) onReady();
  }, [ready, onReady]);
  return null;
}

/**
 * Logged out: only the login screen exists. Logged in: the app — once preferences AND the
 * local mill database are ready, so the first screen never flashes blank or hits an unopened DB.
 */
function Routes({ millReady, onReady }: { millReady: boolean; onReady: () => void }) {
  const { user, booting } = useSession();
  const { ready: prefsReady } = usePreferences();
  // Inter ships with the app; if a file ever fails to load, carry on with the system font
  const [fontsLoaded, fontError] = useFonts(FONT_FILES);
  const coreReady = !booting && (fontsLoaded || !!fontError) && prefsReady;
  const inApp = !!user && prefsReady;
  const [started, setStarted] = useState(false);

  useEffect(() => {
    if (coreReady && !started) setStarted(true);
  }, [coreReady, started]);

  // Signal appReady only after core init AND (for signed-in sessions) the local mill DB are ready
  useEffect(() => {
    if (!started) return;
    if (inApp && !millReady) return;
    onReady();
  }, [started, inApp, millReady, onReady]);

  const [cssBg] = useCSSVariable(['--color-background']).map(String);
  const dark = useColorScheme() === 'dark';
  const contentBg = cssBg && cssBg !== 'undefined' ? cssBg : dark ? '#17110D' : '#F8F4EE';
  if (!coreReady && !started) return null;
  return (
    <>
      {/* the starting style; each screen then sets its own on focus (components/header.tsx useStatusBar) */}
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, animation: 'none', contentStyle: { backgroundColor: contentBg } }}>
        <Stack.Protected guard={inApp}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
        <Stack.Protected guard={!inApp}>
          <Stack.Screen name="login" />
        </Stack.Protected>
      </Stack>
    </>
  );
}

/** Once per downloaded over-the-air update: offer to restart into it now (lib/app-updates.ts). */
function UpdatePrompt() {
  const t = useT();
  const confirm = useConfirm();
  useAppUpdates(async () => {
    if (await confirm({ title: t('updateReady'), message: t('updateReadySub'), confirmText: t('restartNow'), cancelText: t('later') })) await restartIntoUpdate();
  });
  return null;
}
