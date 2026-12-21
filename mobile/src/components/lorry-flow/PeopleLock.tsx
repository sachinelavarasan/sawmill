/**
 * The lock screen on a shared phone (offline mode, lib/local-profile.ts): who are you, then your PIN.
 *
 *   choose    everyone on the phone as big name buttons (the last one to sign in first); skipped
 *             when there is only one person
 *   pin       their name and the PIN pad · "Forgot PIN?" · "Switch person"
 *   forgot    a worker: ask an admin (named) to reset it on People
 *             an admin: the recovery code written down at setup → a new PIN, twice → signed in
 *
 * A right PIN signs that person in (lib/app-lock.tsx `unlockAs`); five wrong ones make the pad
 * wait 30 seconds (there is no other way in to fall back to).
 */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useAppLock, WAIT_AFTER_TRIES_MS, MAX_TRIES } from '../../lib/app-lock';
import { useT } from '../../lib/i18n';
import { people, type Person, useMillPeople } from '../../lib/local-profile';
import { useSession } from '../../lib/session';
import { BrandMark } from '../Brand';
import { PinPad } from '../PinPad';
import { Text, TextInput } from '../text';
import { Avatar, Button, cn, Icon } from '../ui';

type Mode = 'choose' | 'pin' | 'forgot' | 'newPin' | 'newPinAgain';

export function PeopleLock() {
  const t = useT();
  const lock = useAppLock();
  const { user } = useSession();
  const { people: all, millName } = useMillPeople();
  const active = useMemo(() => all.filter((p) => p.active), [all]);
  // the person signed in last first, then admins, then by name
  const ordered = useMemo(
    () => [...active].sort((a, b) => (a.id === user?.id ? -1 : b.id === user?.id ? 1 : a.role !== b.role ? (a.role === 'admin' ? -1 : 1) : a.name.localeCompare(b.name))),
    [active, user?.id],
  );
  const [mode, setMode] = useState<Mode>(active.length > 1 ? 'choose' : 'pin');
  const [who, setWho] = useState<string>(user?.id ?? active[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [firstPin, setFirstPin] = useState('');
  const person = active.find((p) => p.id === who) ?? active[0];
  // after too many wrong PINs: the seconds left, counting down live under the dots
  const [, setTick] = useState(0);
  const waitLeft = Math.max(0, Math.ceil((lock.blockedUntil - Date.now()) / 1000));
  useEffect(() => {
    if (lock.blockedUntil <= Date.now()) return;
    const id = setInterval(() => {
      setTick((n) => n + 1);
      if (Date.now() >= lock.blockedUntil) {
        clearInterval(id);
        setError(null);
      }
    }, 1000);
    return () => clearInterval(id);
  }, [lock.blockedUntil]);

  // each time the lock comes up: choose again (or straight to the PIN when only one person)
  useEffect(() => {
    if (!lock.locked) return;
    setMode(active.length > 1 ? 'choose' : 'pin');
    setWho(user?.id ?? active[0]?.id ?? '');
    setError(null);
    setCode('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lock.locked]);

  if (!person) return null;
  const admins = active.filter((p) => p.role === 'admin');

  const pick = (p: Person) => {
    setWho(p.id);
    setError(null);
    setMode('pin');
  };

  // ── who are you ──
  if (mode === 'choose')
    return (
      <View className="flex-1 gap-5">
        <View className="items-center gap-3">
          <BrandMark size="sm" onDark={false} />
          <View className="items-center gap-0.5">
            <Text className="text-center text-[22px] font-bold tracking-tight text-foreground font-display" accessibilityRole="header">
              {t('whoIsUsing')}
            </Text>
            {!!millName && (
              <Text className="text-center text-[14px] text-muted-foreground" numberOfLines={1}>
                {millName}
              </Text>
            )}
          </View>
        </View>
        <ScrollView className="flex-1" contentContainerClassName="gap-2.5 pb-4">
          {ordered.map((p) => (
            <Pressable
              key={p.id}
              onPress={() => pick(p)}
              accessibilityRole="button"
              accessibilityLabel={`${p.name}${p.role === 'admin' ? `, ${t('admin')}` : ''}`}
              className={cn(
                'min-h-[64px] flex-row items-center gap-3 rounded-2xl border bg-card px-4 py-2.5 active:bg-secondary',
                p.id === user?.id ? 'border-saffron' : 'border-control-border',
              )}
            >
              <Avatar name={p.name} size="md" tone={p.role === 'admin' ? 'saffron' : 'navy'} />
              <Text className="min-w-0 flex-1 text-[18px] font-semibold text-foreground" numberOfLines={1}>
                {p.name}
              </Text>
              {p.role === 'admin' && <SmallTag text={t('admin')} />}
              <Icon name="chevron-right" size={18} colorClassName="accent-muted-foreground" />
            </Pressable>
          ))}
        </ScrollView>
      </View>
    );

  const head = (
    <View className="items-center gap-2">
      <View className="rounded-full border-[3px] border-saffron p-1">
        <Avatar name={person.name} size="lg" tone="hero" />
      </View>
      <Text className="text-[20px] font-bold tracking-tight text-foreground font-display" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
        {person.name}
      </Text>
      {!!millName && (
        <Text className="-mt-1 text-[14px] text-muted-foreground" numberOfLines={1}>
          {millName}
        </Text>
      )}
    </View>
  );

  // ── forgot: a worker asks an admin; an admin uses the recovery code ──
  if (mode === 'forgot')
    return (
      <View className="flex-1 justify-between">
        <View className="gap-5">
          {head}
          {person.role === 'admin' ? (
            <View className="gap-3">
              <Text className="text-center text-[16px] text-foreground">{t('enterRecoveryCode')}</Text>
              <TextInput
                value={code}
                onChangeText={(v) => {
                  // typed as it was written down: ABCD-2345 (the dash goes in by itself)
                  const c = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
                  setCode(c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c);
                  setError(null);
                }}
                maxLength={9}
                autoFocus
                autoCapitalize="characters"
                autoCorrect={false}
                placeholder="ABCD-2345"
                placeholderTextColorClassName="accent-muted-foreground"
                accessibilityLabel={t('recoveryCode')}
                className="h-14 rounded-2xl border border-input bg-card px-4 text-center text-[22px] font-semibold tracking-[4px] text-foreground"
              />
              {!!error && <Text className="text-center text-sm font-medium text-destructive">{error}</Text>}
              <Button
                title={t('continue')}
                disabled={code.replace(/[^A-Z0-9]/gi, '').length < 8}
                onPress={async () => {
                  if (await people.checkRecoveryCode(code)) {
                    setError(null);
                    setMode('newPin');
                  } else setError(t('recoveryCodeWrong'));
                }}
              />
            </View>
          ) : (
            <View className="gap-2 rounded-2xl bg-card px-4 py-4">
              <Text className="text-[16px] font-semibold text-foreground">{t('askAdminToReset')}</Text>
              <Text className="text-[15px] text-muted-foreground">{admins.map((a) => a.name).join(', ')}</Text>
              <Text className="text-[13px] text-muted-foreground">{t('askAdminHow')}</Text>
            </View>
          )}
        </View>
        <Button kind="ghost" size="md" title={t('back')} onPress={() => (setError(null), setCode(''), setMode('pin'))} />
      </View>
    );

  // ── a new PIN after the recovery code ──
  if (mode === 'newPin' || mode === 'newPinAgain')
    return (
      <View className="flex-1 justify-between">
        {head}
        <PinPad
          title={mode === 'newPin' ? t('setPin') : t('confirmPin')}
          error={error}
          resetKey={mode}
          onComplete={async (pin) => {
            if (mode === 'newPin') {
              setFirstPin(pin);
              setError(null);
              setMode('newPinAgain');
              return;
            }
            if (pin !== firstPin) {
              setError(t('pinMismatch'));
              setMode('newPin');
              return;
            }
            await lock.setPinFor(person.id, pin);
            await lock.unlockAs(person.id, pin);
          }}
        />
        <View />
      </View>
    );

  // ── the PIN ──
  return (
    <View className="flex-1 justify-between">
      {head}
      <PinPad
        title={t('enterPin')}
        error={waitLeft > 0 ? t('pinWait', { n: waitLeft }) : error}
        resetKey={who}
        onComplete={async (pin) => {
          const waitMs = lock.blockedUntil - Date.now();
          if (waitMs > 0) return setError(t('pinWait', { n: Math.ceil(waitMs / 1000) }));
          if (await lock.unlockAs(person.id, pin)) return;
          if (lock.tries + 1 >= MAX_TRIES) setError(t('pinWait', { n: WAIT_AFTER_TRIES_MS / 1000 }));
          else setError(t('wrongPin', { n: Math.max(0, MAX_TRIES - lock.tries - 1) }));
        }}
      />
      <View className="flex-row items-center justify-center gap-2">
        <Button kind="ghost" size="md" title={t('forgotPin')} onPress={() => (setError(null), setMode('forgot'))} />
        {active.length > 1 && <Button kind="ghost" size="md" icon="users" title={t('switchPerson')} onPress={() => (setError(null), setMode('choose'))} />}
      </View>
    </View>
  );
}

/** A small label (Admin, You): secondary, kept small. */
export function SmallTag({ text, tone = 'saffron' }: { text: string; tone?: 'saffron' | 'plain' }) {
  return (
    <View className={cn('shrink-0 rounded-full px-2 py-0.5', tone === 'saffron' ? 'bg-saffron-soft' : 'bg-secondary')}>
      <Text className={cn('text-[12px] font-semibold', tone === 'saffron' ? 'text-saffron-strong' : 'text-muted-foreground')} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}
