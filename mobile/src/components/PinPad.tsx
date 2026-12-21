/**
 * PIN entry for the app lock: four dots and a big keypad (no phone keyboard). Calls `onComplete`
 * as soon as the fourth digit is pressed. The bottom-left key is optional (fingerprint).
 * A try that ends with an error shakes the dots (and buzzes), so a wrong PIN is felt, not only read.
 */
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { PIN_LENGTH } from '../lib/app-lock';
import { useT } from '../lib/i18n';
import { Tap } from './motion';
import { Text } from './text';
import { cn, Icon, type IconName } from './ui';

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function PinPad({
  title,
  error,
  onComplete,
  extraKey,
  onDark,
  resetKey,
}: {
  /** over the dots; leave out when the screen's own heading already says it */
  title?: string;
  error?: string | null;
  /** may be async; the dots clear when it settles */
  onComplete: (pin: string) => unknown;
  extraKey?: { icon: IconName; label: string; onPress: () => void };
  /** on the navy lock screen */
  onDark?: boolean;
  /** change it to clear the dots (e.g. moving from "choose" to "confirm") */
  resetKey?: unknown;
}) {
  const t = useT();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  // counts finished tries: when one settles with an error showing, the dots shake
  const [tries, setTries] = useState(0);
  const shake = useSharedValue(0);
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.value }] }));
  const seenTries = useRef(0);

  useEffect(() => setPin(''), [resetKey]);
  useEffect(() => {
    if (tries === seenTries.current) return;
    seenTries.current = tries;
    if (!error) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);
    const d = { duration: 55 };
    shake.value = withSequence(withTiming(-10, d), withTiming(10, d), withTiming(-7, d), withTiming(7, d), withTiming(0, d));
  }, [tries, error, shake]);

  async function press(d: string) {
    if (busy || pin.length >= PIN_LENGTH) return;
    const next = pin + d;
    setPin(next);
    if (next.length < PIN_LENGTH) return;
    setBusy(true);
    try {
      await onComplete(next);
    } finally {
      setPin('');
      setBusy(false);
      setTries((n) => n + 1);
    }
  }

  const fg = onDark ? 'text-hero-foreground' : 'text-foreground';
  const key = cn('h-[68px] w-[30%] items-center justify-center rounded-full', onDark ? 'bg-hero-chip active:bg-hero-border' : 'bg-card shadow-sm shadow-black/5 active:bg-secondary');

  return (
    <View className="w-full max-w-[340px] items-center gap-6 self-center">
      {!!title && <Text className={cn('text-center text-lg font-semibold', fg)}>{title}</Text>}
      <Animated.View style={shakeStyle} className="flex-row gap-5" accessibilityLabel={`${pin.length} / ${PIN_LENGTH}`}>
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <View
            key={i}
            className={cn(
              'h-[18px] w-[18px] rounded-full border-2',
              error && !pin.length ? 'border-destructive' : onDark ? 'border-hero-foreground' : 'border-foreground',
              i < pin.length && (onDark ? 'bg-hero-foreground' : 'border-saffron bg-saffron'),
            )}
          />
        ))}
      </Animated.View>
      <Text className={cn('min-h-5 text-center text-sm font-medium', error ? 'text-destructive' : 'text-transparent')} accessibilityLiveRegion="polite">
        {error ?? ' '}
      </Text>
      <View className="w-full flex-row flex-wrap justify-between gap-y-3">
        {DIGITS.map((d) => (
          <Tap key={d} scale={0.92} haptic onPress={() => void press(d)} accessibilityRole="button" accessibilityLabel={d} className={key}>
            <Text className={cn('text-[28px] font-semibold', fg)}>{d}</Text>
          </Tap>
        ))}
        {extraKey ? (
          <Tap scale={0.92} onPress={extraKey.onPress} accessibilityRole="button" accessibilityLabel={extraKey.label} className={key}>
            <Icon name={extraKey.icon} size={28} colorClassName={onDark ? 'accent-saffron' : 'accent-foreground'} />
          </Tap>
        ) : (
          <View className="w-[30%]" />
        )}
        <Tap scale={0.92} haptic onPress={() => void press('0')} accessibilityRole="button" accessibilityLabel="0" className={key}>
          <Text className={cn('text-[28px] font-semibold', fg)}>0</Text>
        </Tap>
        <Tap scale={0.92} onPress={() => setPin((p) => p.slice(0, -1))} accessibilityRole="button" accessibilityLabel={t('delete')} className={key}>
          <Icon name="delete" size={26} colorClassName={onDark ? 'accent-hero-foreground' : 'accent-foreground'} />
        </Tap>
      </View>
    </View>
  );
}
