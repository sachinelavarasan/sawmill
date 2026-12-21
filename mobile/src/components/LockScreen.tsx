/**
 * The app lock screen (lib/app-lock.tsx), drawn over everything while locked: PIN pad, the
 * fingerprint key when turned on (and offered straight away), and "Sign in with password instead".
 * While the lock setting is still being read at start-up it is a plain cream cover, so the app
 * never flashes into view before the lock decides.
 */
import { useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MAX_TRIES, useAppLock, WAIT_AFTER_TRIES_MS } from '../lib/app-lock';
import { LOCAL_FIRST, LOCAL_ONLY } from '../lib/offline-mode';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { BrandMark } from './Brand';
import { PeopleLock } from './lorry-flow/PeopleLock';
import { PinPad } from './PinPad';
import { Text } from './text';
import { Avatar, Button, LangPills } from './ui';

export function LockScreen() {
  const lock = useAppLock();
  const { user, logout } = useSession();
  const t = useT();
  const insets = useSafeAreaInsets();
  const [error, setError] = useState<string | null>(null);
  const prompted = useRef(false);
  const show = !!user && (lock.checking || lock.locked);

  // offer the fingerprint once each time the lock appears
  useEffect(() => {
    if (!lock.locked) {
      prompted.current = false;
      setError(null);
      return;
    }
    if (lock.biometric && !prompted.current) {
      prompted.current = true;
      void lock.unlockWithBiometric(t('unlockPrompt'), t('cancel'));
    }
  }, [lock.locked, lock.biometric, lock, t]);

  // Android back must not slip past the lock
  useEffect(() => {
    if (!show) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [show]);

  if (!show || !user) return null;

  return (
    <View style={[StyleSheet.absoluteFill, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]} className="z-50 items-center justify-between bg-background px-6">
      <View className="w-full flex-row justify-end">
        <LangPills />
      </View>
      {/* offline, a shared phone: who are you, then your PIN */}
      {lock.locked && LOCAL_ONLY && <PeopleLock />}
      {lock.locked && !LOCAL_ONLY && (
        <>
          <View className="items-center gap-4">
            <BrandMark size="sm" onDark={false} />
            <View className="items-center gap-2">
              <View className="rounded-full border-[3px] border-saffron p-1">
                <Avatar name={user.name} size="lg" tone="hero" />
              </View>
              <Text className="text-base font-semibold text-foreground">{user.name}</Text>
            </View>
          </View>
          <PinPad
            title={t('enterPin')}
            error={error}
            extraKey={lock.biometric ? { icon: 'fingerprint', label: t('useFingerprint'), onPress: () => void lock.unlockWithBiometric(t('unlockPrompt'), t('cancel')) } : undefined}
            onComplete={async (pin) => {
              const waitMs = lock.blockedUntil - Date.now();
              if (waitMs > 0) return setError(t('pinWait', { n: Math.ceil(waitMs / 1000) }));
              const ok = await lock.unlockWithPin(pin);
              if (ok) return;
              // offline: the last wrong try starts a wait instead of signing out
              if ((LOCAL_ONLY || LOCAL_FIRST) && lock.tries + 1 >= MAX_TRIES) setError(t('pinWait', { n: WAIT_AFTER_TRIES_MS / 1000 }));
              else setError(t('wrongPin', { n: Math.max(0, MAX_TRIES - lock.tries - 1) }));
            }}
          />
          {/* offline there is no password: the PIN is the only way in */}
          {LOCAL_ONLY ? <View /> : <Button kind="ghost" size="md" title={t('usePassword')} onPress={() => void logout()} />}
        </>
      )}
    </View>
  );
}
