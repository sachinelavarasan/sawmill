/**
 * The phone's copy (lib/mill-store.ts) and its sync (lib/sync.ts), as the screens see them:
 *
 *   useOpenMill   opens the signed-in person's copy (in app/(app)/_layout.tsx, before any screen)
 *   MillSync      runs sync in the background: at once, when the app comes back, after a change,
 *                 every 20 s while anything waits and every 2 min otherwise. Off in LOCAL_ONLY.
 *   SyncLine      the small line on Home: "✓ Saved on this phone", "↻ 3 waiting to sync", …
 *   SyncMark      the same, for one record (lists and record pages)
 */
import { useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { useT } from '../../lib/i18n';
import { conflictCount, isStoreOpen, openStore, pendingCount, syncMark, useMill, type WoodInRec, type WoodOutRec } from '../../lib/mill-store';
import { LOCAL_USER_ID } from '../../lib/local-profile';
import { LOCAL_ONLY } from '../../lib/offline-mode';
import { invalidateOperations } from '../../lib/query';
import { useSession } from '../../lib/session';
import { syncNow, useSyncStatus } from '../../lib/sync';
import { Text } from '../text';
import { cn, Icon, type IconName } from '../ui';

/** A few common woods so the first Wood In on a phone with no server is taps, not typing. */

/**
 * Open the mill's copy as the signed-in person after the first frame paints so synchronous
 * SQLite open/read never blocks the splash animation. Returns `true` once ready.
 */
export function useOpenMill(): boolean {
  const user = useSession().user;
  const storeId = user ? (LOCAL_ONLY ? LOCAL_USER_ID : user.id) : '';
  const [ready, setReady] = useState(() => !user || isStoreOpen(storeId));

  useEffect(() => {
    if (!user) {
      setReady(true);
      return;
    }
    if (isStoreOpen(storeId)) {
      openStore(user.id, user.name, [], storeId);
      setReady(true);
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    setReady(false);
    // yield one frame so the splash animation paints before SQLite's synchronous open/read
    const raf = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        if (!alive) return;
        openStore(user.id, user.name, [], storeId);
        setReady(true);
      }, 0);
    });
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
    };
  }, [user, storeId]);

  return ready;
}

const FAST_MS = 20_000;
const SLOW_MS = 120_000;

export function MillSync() {
  const mill = useMill();
  const pending = pendingCount(mill);
  const t0 = useRef(0);

  // a pass at once, then on a timer: quick while anything waits
  useEffect(() => {
    if (LOCAL_ONLY) return;
    const run = () => {
      t0.current = Date.now();
      void syncNow().then(() => void invalidateOperations());
    };
    run();
    const timer = setInterval(run, pending ? FAST_MS : SLOW_MS);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && run());
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [pending > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // soon after something new is saved
  useEffect(() => {
    if (LOCAL_ONLY || !pending) return;
    const timer = setTimeout(() => void syncNow(), 1500);
    return () => clearTimeout(timer);
  }, [pending]);

  return null;
}

/** The line on Home: where the phone's work stands with the server, in plain words. */
export function SyncLine() {
  const t = useT();
  const mill = useMill();
  const sync = useSyncStatus();
  const pending = pendingCount(mill);
  const conflicts = conflictCount(mill);
  // the offline app: everything is on this phone, nothing to say
  if (LOCAL_ONLY) return null;
  let icon: IconName = 'check-circle';
  let text = t('savedOnPhone');
  let tone: 'good' | 'wait' | 'bad' = 'good';
  if (!LOCAL_ONLY) {
    if (conflicts) [icon, text, tone] = ['alert-circle', t('needsOwnerCheckN', { n: conflicts }), 'bad'];
    else if (sync.syncing && pending) [icon, text, tone] = ['refresh-cw', t('syncing'), 'wait'];
    else if (pending) [icon, text, tone] = ['refresh-cw', pending === 1 ? t('waitingToSyncOne') : t('waitingToSyncN', { n: pending }), 'wait'];
    else if (mill.lastSyncAt) [icon, text, tone] = ['check-circle', t('allSynced'), 'good'];
  }
  return (
    <View
      accessibilityRole="text"
      className={cn('max-w-full shrink flex-row items-center gap-1 self-start rounded-full px-2 py-0.5', tone === 'good' ? 'bg-success-soft' : tone === 'wait' ? 'bg-info-soft' : 'bg-warning-soft')}
    >
      <Icon name={icon} size={12} colorClassName={tone === 'good' ? 'accent-success' : tone === 'wait' ? 'accent-info' : 'accent-warning'} />
      <Text className={cn('shrink text-[12px] font-semibold', tone === 'good' ? 'text-success' : tone === 'wait' ? 'text-info' : 'text-warning')} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

/**
 * One record's mark: waiting to sync · will try again · synced. Nothing in the offline app
 * (LOCAL_ONLY): every record is on this phone, so saying so tells nobody anything.
 */
export function SyncMark({ rec }: { rec: WoodInRec | WoodOutRec }) {
  const t = useT();
  if (LOCAL_ONLY) return null;
  const m = syncMark(rec);
  if (m === 'synced') return <Mark icon="check" text={t('synced')} cls="text-success" fg="accent-success" />;
  if (m === 'failed') return <Mark icon="refresh-cw" text={t('willRetry')} cls="text-warning" fg="accent-warning" />;
  return <Mark icon="smartphone" text={t('waitingToSync')} cls="text-info" fg="accent-info" />;
}

function Mark({ icon, text, cls, fg }: { icon: IconName; text: string; cls: string; fg: string }) {
  return (
    <View className="shrink flex-row items-center gap-1">
      <Icon name={icon} size={13} colorClassName={fg} />
      <Text className={cn('shrink text-[13px] font-semibold', cls)} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}
