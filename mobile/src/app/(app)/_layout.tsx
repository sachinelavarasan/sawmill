import { Stack } from 'expo-router';
import { useEffect } from 'react';
import { AppState, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import { MillSync, useOpenMill } from '../../components/lorry-flow/sync-ui';
import { useReportMillReady } from '../../components/SplashOverlay';
import { toast } from '../../components/toast';
import { LORRY_FLOW_ONLY } from '../../lib/lorry-mode';
import { useT } from '../../lib/i18n';
import { flushPending, usePendingLogs } from '../../lib/offline-logs';
import { invalidateOperations } from '../../lib/query';
import { useSession } from '../../lib/session';

/**
 * Everything after login: the tabs, plus records and forms opened full screen on top of them.
 * In the simple app (lib/lorry-mode.ts) the phone's copy and its background sync live here.
 */
export default function AppLayout() {
  const [contentBg] = useCSSVariable(['--color-background']).map(String);
  // open the phone's copy after first paint so the splash animation runs smoothly
  const millReady = useOpenMill();
  useReportMillReady(millReady);
  if (!millReady) return <View className="flex-1 bg-background" />;
  return (
    <>
      {LORRY_FLOW_ONLY ? <MillSync /> : <PendingLogsSync />}
      <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right', contentStyle: { backgroundColor: contentBg } }} />
    </>
  );
}

const RETRY_MS = 20_000;

/**
 * Sends logs measured offline (lib/offline-logs.ts) whatever screen is open: at once, when the
 * app returns to the foreground, and every 20 s while any are waiting.
 */
function PendingLogsSync() {
  const t = useT();
  const userId = useSession().user?.id;
  // a yes/no, not the count: sending one log must not restart the timer (or toast the same batch twice)
  const hasWaiting = usePendingLogs(userId).some((p) => !p.error);

  useEffect(() => {
    if (!userId || !hasWaiting) return;
    let running = false;
    const send = async () => {
      if (running) return; // a slow send (20 s timeout) can outlast the timer
      running = true;
      try {
        const sent = await flushPending(userId);
        if (sent.length) {
          toast(t('pendingSent', { n: sent.length }));
          void invalidateOperations();
        }
      } finally {
        running = false;
      }
    };
    void send();
    const timer = setInterval(() => void send(), RETRY_MS);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void send());
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [userId, hasWaiting, t]);

  return null;
}
