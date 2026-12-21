/**
 * TimberTrail app-launch splash: minimal, dark, centred.
 *
 * Hand-off: the native splash (expo-splash-screen, app.config.js) shows the original icon
 * (`assets/images/splash-icon.png`, 96dp) from the first frame, while JavaScript loads. On Android it
 * holds back every app frame until `SplashScreen.hide()`; this overlay calls that once it is laid
 * out with its icon loaded, so the first app frame is this overlay — same icon, size and colour.
 *
 * Theme: the background follows the app's Light/Dark setting — cream #F8F4EE or walnut #17110D.
 * modules/splash-theme hands that setting to Android, so the native splash and the colour scheme
 * this overlay reads on its first frame (`Appearance`) already agree; nothing changes colour.
 * This overlay's first frame draws the same icon at the same size and place, and only then hides
 * the native splash, so there is no white flash, blank frame or second logo.
 *
 *   1. Icon entrance — the launcher's zoom-in and the native splash bring the icon in; here it
 *      continues with a subtle scale-up (or a fade + scale-up when no native splash was shown).
 *   2. Timber shine — a soft warm sheen travels once across the icon, like light on planed wood.
 *   3. Brand reveal — the icon lifts; "Timber" (warm white) "Trail" (saffron) in Manrope Bold fades
 *      in, a saffron trail stroke draws underneath, then the tagline.
 *      A small "by CRAFTEDSOFT" credit fades in at the bottom.
 *   4. Exit — after a short hold, once BOTH the app is ready (`ready`) and the animation is done
 *      (`animDone`), the overlay fades out over the login / home screen.
 *
 * Everything animates transform / opacity / one SVG stroke on the UI thread (Reanimated), so it
 * stays smooth on low-end Android while JS is busy restoring the session and opening the mill DB.
 */
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Appearance, Image, Platform, StyleSheet, Text as RNText, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { initialWindowMetrics } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { APP_TAGLINE, BRAND_COLORS, WORDMARK } from '../lib/brand';

/** The original TimberTrail icon (brand/icon-dark/android-icon-512.png, outside corners transparent). */
const ORIGINAL_ICON = require('../../assets/images/splash-icon.png');
/**
 * On Android, draw the native splash's own image (res/drawable/splashscreen_logo, made by the
 * expo-splash-screen plugin from splash-icon.png): it is already inside the app, so it shows at once —
 * even in a debug build, where `require`d images come from Metro over the network — and it is
 * pixel-for-pixel what the native splash showed. That image is the icon centred on a 288dp canvas.
 */
const NATIVE_LOGO = Platform.OS === 'android' ? { uri: 'splashscreen_logo' } : null;
const NATIVE_CANVAS = 288;

/** Embedded natively by the expo-font plugin (app.config.js); loaded here too as a fallback. */
const SPLASH_FONTS = {
  Manrope_700Bold: require('../../assets/fonts/Manrope_700Bold.ttf'),
  Manrope_600SemiBold: require('../../assets/fonts/Manrope_600SemiBold.ttf'),
};

/** Same values as --color-background / --color-foreground / --color-muted-foreground (global.css). */
const PALETTE = {
  light: { bg: '#F8F4EE', name: '#2A1A10', muted: '#7A685A' },
  dark: { bg: '#17110D', name: '#F3EAE1', muted: '#B3A08F' },
} as const;
type SplashScheme = keyof typeof PALETTE;

/**
 * The scheme the native splash was drawn in: Android 12+ uses the app's theme (set through
 * modules/splash-theme), older Android the phone's. `Appearance` reports exactly that.
 */
export function splashScheme(): SplashScheme {
  return Appearance.getColorScheme() === 'dark' ? 'dark' : 'light';
}
export const splashBackground = () => PALETTE[splashScheme()].bg;
/** Must equal `imageWidth` of the expo-splash-screen plugin in app.config.js. */
const ICON_SIZE = 96;
/** Clip for the sheen — a circle radius that stays inside the icon's rounded-square corners. */
const SHEEN_CLIP_RADIUS = 30;
/** How far the group rises so icon + wordmark end up centred together. */
const LIFT = -50;

const T = {
  iconGrow: 520,
  sheenAt: 260,
  sheenFor: 900,
  liftAt: 640,
  wordAt: 760,
  trailAt: 1020,
  taglineAt: 1180,
  creditAt: 1300,
  done: 1560,
  hold: 380,
  exit: 320,
  fontWait: 900,
};
export const ANIM_DURATION_MS = T.done + T.hold;

// Keep the native splash up until this overlay is ready to take over (module scope: before the first
// render, and before expo-router would hide it on its own). A short fade covers the swap.
void SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ duration: 220, fade: true });
// last resort: never leave someone stuck on the native splash
const failsafe = setTimeout(() => SplashScreen.hide(), 6000);
function hideNativeSplash() {
  clearTimeout(failsafe);
  SplashScreen.hide();
}

const EASE_OUT = Easing.out(Easing.cubic);
const EASE_IN_OUT = Easing.inOut(Easing.cubic);

const TRAIL_LEN = 86;
const CREDIT_BOTTOM = (initialWindowMetrics?.insets.bottom ?? 0) + 32;
const AnimatedPath = Animated.createAnimatedComponent(Path);

/** Shared readiness signal so nested layouts (e.g. `(app)/_layout.tsx`) can report DB/route ready. */
export const StartupReadyContext = createContext<{ reportMillReady: () => void }>({
  reportMillReady: () => {},
});

export function useReportMillReady(ready: boolean) {
  const { reportMillReady } = useContext(StartupReadyContext);
  useEffect(() => {
    if (ready) reportMillReady();
  }, [ready, reportMillReady]);
}

export function SplashOverlay({ ready, onFinish }: { ready: boolean; onFinish: () => void }) {
  const reducedMotion = useReducedMotion();
  // fixed for the splash's lifetime, so a theme change while it shows can't flip its colours
  const [colors] = useState(() => PALETTE[splashScheme()]);
  const [fontsLoaded, fontError] = useFonts(SPLASH_FONTS);
  const [fontWaitOver, setFontWaitOver] = useState(false);
  const fontsReady = fontsLoaded || !!fontError || fontWaitOver;

  const [wordDue, setWordDue] = useState(false);
  const [animDone, setAnimDone] = useState(false);

  const laidOut = useRef(false);
  const iconLoaded = useRef(false);
  const started = useRef(false);
  const revealed = useRef(false);
  const exiting = useRef(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(setTimeout(fn, ms));
  }, []);

  // Frame 0 matches the native splash: icon already in place, full size, fully visible.
  const iconOpacity = useSharedValue(1);
  const iconScale = useSharedValue(1);
  const groupY = useSharedValue(0);
  const sheenX = useSharedValue(-ICON_SIZE * 1.1);
  const sheenOpacity = useSharedValue(0);
  const wordOpacity = useSharedValue(0);
  const wordY = useSharedValue(8);
  const trailOffset = useSharedValue(TRAIL_LEN);
  const trailOpacity = useSharedValue(0);
  const taglineOpacity = useSharedValue(0);
  const creditOpacity = useSharedValue(0);
  const creditY = useSharedValue(6);
  const overlayOpacity = useSharedValue(1);
  const contentScale = useSharedValue(1);

  /** Stages 1–2 start once the overlay is on screen with its icon decoded. */
  const start = useCallback(() => {
    if (started.current) return;
    started.current = true;

    // the overlay is laid out and its icon loaded: let Android draw it under the fading native splash
    hideNativeSplash();

    if (reducedMotion) {
      groupY.value = LIFT;
      setWordDue(true);
      return;
    }

    // Stage 1: carry on from the native splash's icon with a subtle scale-up
    iconScale.value = withTiming(1.06, { duration: T.iconGrow, easing: EASE_OUT });

    // Stage 2: one soft sheen across the icon
    sheenOpacity.value = withDelay(T.sheenAt, withSequence(
      withTiming(1, { duration: 160 }),
      withDelay(T.sheenFor - 360, withTiming(0, { duration: 200 })),
    ));
    sheenX.value = withDelay(T.sheenAt, withTiming(ICON_SIZE * 1.1, { duration: T.sheenFor, easing: EASE_IN_OUT }));

    // Stage 3 begins with the lift; the words wait for Manrope (see the effect below)
    groupY.value = withDelay(T.liftAt, withTiming(LIFT, { duration: 460, easing: EASE_IN_OUT }));
    later(() => setWordDue(true), T.wordAt);
  }, [reducedMotion, iconScale, sheenOpacity, sheenX, groupY, later]);

  const maybeStart = useCallback(() => {
    if (laidOut.current && iconLoaded.current) start();
  }, [start]);

  const onLayout = useCallback(() => {
    laidOut.current = true;
    maybeStart();
    // Wait for the icon to be decoded before uncovering the overlay — otherwise the first frame is an
    // empty background and the icon pops in late. Debug builds fetch the image from Metro over the
    // network, which can take a while; only give up after 1.5s.
    later(() => {
      iconLoaded.current = true;
      maybeStart();
    }, 1500);
  }, [maybeStart, later]);

  const onIconLoad = useCallback(() => {
    iconLoaded.current = true;
    maybeStart();
  }, [maybeStart]);

  useEffect(() => {
    later(() => setFontWaitOver(true), T.fontWait);
    const list = timers.current;
    return () => list.forEach(clearTimeout);
  }, [later]);

  // Stage 3: brand reveal, once it is due and the wordmark font is there
  useEffect(() => {
    if (!wordDue || !fontsReady || revealed.current) return;
    revealed.current = true;

    if (reducedMotion) {
      wordOpacity.value = withTiming(1, { duration: 200 });
      wordY.value = 0;
      trailOffset.value = 0;
      trailOpacity.value = withTiming(1, { duration: 200 });
      taglineOpacity.value = withTiming(1, { duration: 200 });
      creditOpacity.value = withTiming(1, { duration: 200 });
      creditY.value = 0;
      later(() => setAnimDone(true), 600);
      return;
    }

    wordOpacity.value = withTiming(1, { duration: 420, easing: EASE_OUT });
    wordY.value = withTiming(0, { duration: 460, easing: EASE_OUT });
    const trailDelay = T.trailAt - T.wordAt;
    trailOpacity.value = withDelay(trailDelay, withTiming(1, { duration: 90 }));
    trailOffset.value = withDelay(trailDelay, withTiming(0, { duration: 420, easing: EASE_IN_OUT }));
    taglineOpacity.value = withDelay(T.taglineAt - T.wordAt, withTiming(1, { duration: 380, easing: EASE_OUT }));
    creditOpacity.value = withDelay(T.creditAt - T.wordAt, withTiming(1, { duration: 420, easing: EASE_OUT }));
    creditY.value = withDelay(T.creditAt - T.wordAt, withTiming(0, { duration: 460, easing: EASE_OUT }));
    later(() => setAnimDone(true), T.done - T.wordAt + T.hold);
  }, [wordDue, fontsReady, reducedMotion, wordOpacity, wordY, trailOffset, trailOpacity, taglineOpacity, creditOpacity, creditY, later]);

  // Stage 4: leave only when the app is ready AND the animation has played
  useEffect(() => {
    if (!ready || !animDone || exiting.current) return;
    exiting.current = true;
    // one frame so the first app screen is laid out underneath before we uncover it
    const raf = requestAnimationFrame(() => {
      contentScale.value = withTiming(1.03, { duration: T.exit, easing: EASE_OUT });
      overlayOpacity.value = withTiming(0, { duration: T.exit, easing: EASE_OUT });
      later(onFinish, T.exit);
    });
    return () => cancelAnimationFrame(raf);
  }, [ready, animDone, onFinish, overlayOpacity, contentScale, later]);

  const overlayStyle = useAnimatedStyle(() => ({ opacity: overlayOpacity.value }));
  const groupStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: groupY.value }, { scale: contentScale.value }],
  }));
  const iconStyle = useAnimatedStyle(() => ({
    opacity: iconOpacity.value,
    transform: [{ scale: iconScale.value }],
  }));
  const sheenStyle = useAnimatedStyle(() => ({
    opacity: sheenOpacity.value,
    transform: [{ translateX: sheenX.value }, { rotate: '20deg' }],
  }));
  const wordStyle = useAnimatedStyle(() => ({
    opacity: wordOpacity.value,
    transform: [{ translateY: wordY.value }],
  }));
  const trailProps = useAnimatedProps(() => ({
    strokeDashoffset: trailOffset.value,
    strokeOpacity: trailOpacity.value,
  }));
  const taglineStyle = useAnimatedStyle(() => ({ opacity: taglineOpacity.value }));
  const creditStyle = useAnimatedStyle(() => ({
    opacity: creditOpacity.value,
    transform: [{ translateY: creditY.value }],
  }));

  return (
    <Animated.View
      onLayout={onLayout}
      pointerEvents={exiting.current ? 'none' : 'auto'}
      style={[StyleSheet.absoluteFill, styles.container, { backgroundColor: colors.bg }, overlayStyle]}
      accessible
      accessibilityLabel={`${WORDMARK.main}${WORDMARK.accent}`}
    >
      <StatusBar style={colors === PALETTE.dark ? 'light' : 'dark'} />

      <Animated.View style={[StyleSheet.absoluteFill, groupStyle]} pointerEvents="none">
        {/* Icon: exactly centred, like the native splash */}
        <Animated.View style={[styles.icon, iconStyle]}>
          {NATIVE_LOGO ? (
            <Image source={NATIVE_LOGO} style={styles.nativeLogo} fadeDuration={0} onLoad={onIconLoad} onError={onIconLoad} />
          ) : (
            <Image source={ORIGINAL_ICON} style={styles.iconImg} fadeDuration={0} onLoad={onIconLoad} onError={onIconLoad} />
          )}
          <View style={styles.sheenClip}>
            <Animated.View style={[styles.sheen, sheenStyle]}>
              <Svg width={44} height={ICON_SIZE * 1.6}>
                <Defs>
                  <LinearGradient id="sheen" x1="0" y1="0" x2="1" y2="0">
                    <Stop offset="0" stopColor={BRAND_COLORS.timberEnd} stopOpacity={0} />
                    <Stop offset="0.5" stopColor={BRAND_COLORS.warmWhite} stopOpacity={0.26} />
                    <Stop offset="1" stopColor={BRAND_COLORS.timberEnd} stopOpacity={0} />
                  </LinearGradient>
                </Defs>
                <Rect width={44} height={ICON_SIZE * 1.6} fill="url(#sheen)" />
              </Svg>
            </Animated.View>
          </View>
        </Animated.View>

        {/* Brand: hangs below the icon, so the icon never moves when it appears */}
        <View style={styles.brand}>
          <Animated.View style={wordStyle}>
            <RNText style={styles.wordmark} allowFontScaling={false}>
              <RNText style={{ color: colors.name }}>{WORDMARK.main}</RNText>
              <RNText style={{ color: BRAND_COLORS.saffron }}>{WORDMARK.accent}</RNText>
            </RNText>
          </Animated.View>

          {/* the orange trail from the icon, drawn once under the name */}
          <Svg width={90} height={14} style={styles.trail}>
            <AnimatedPath
              d="M3 11 C 26 13, 56 10, 87 3"
              stroke={BRAND_COLORS.saffron}
              strokeWidth={2.5}
              strokeLinecap="round"
              fill="none"
              strokeDasharray={[TRAIL_LEN, TRAIL_LEN]}
              animatedProps={trailProps}
            />
          </Svg>

          <Animated.Text style={[styles.tagline, { color: colors.muted }, taglineStyle]} allowFontScaling={false}>
            {APP_TAGLINE.replace(/\.$/, '')}
          </Animated.Text>
        </View>
      </Animated.View>

      {/* maker's credit, pinned above the navigation bar */}
      <Animated.View style={[styles.credit, { bottom: CREDIT_BOTTOM }, creditStyle]} pointerEvents="none">
        <RNText style={[styles.creditBy, { color: colors.muted }]} allowFontScaling={false}>
          by
        </RNText>
        <RNText style={styles.creditName} allowFontScaling={false}>
          CRAFTEDSOFT
        </RNText>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    zIndex: 50,
  },
  icon: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: ICON_SIZE,
    height: ICON_SIZE,
    marginTop: -ICON_SIZE / 2,
    marginLeft: -ICON_SIZE / 2,
  },
  iconImg: {
    width: ICON_SIZE,
    height: ICON_SIZE,
  },
  nativeLogo: {
    position: 'absolute',
    width: NATIVE_CANVAS,
    height: NATIVE_CANVAS,
    top: (ICON_SIZE - NATIVE_CANVAS) / 2,
    left: (ICON_SIZE - NATIVE_CANVAS) / 2,
  },
  sheenClip: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    borderRadius: SHEEN_CLIP_RADIUS,
    overflow: 'hidden',
  },
  sheen: {
    position: 'absolute',
    top: -ICON_SIZE * 0.3,
    left: ICON_SIZE / 2 - 22,
  },
  brand: {
    position: 'absolute',
    top: '50%',
    left: 0,
    right: 0,
    marginTop: ICON_SIZE / 2 + 22,
    alignItems: 'center',
  },
  wordmark: {
    fontFamily: 'Manrope_700Bold',
    fontSize: 30,
    lineHeight: 38,
    letterSpacing: -0.3,
  },
  trail: {
    marginTop: 4,
  },
  tagline: {
    marginTop: 10,
    fontFamily: 'Manrope_600SemiBold',
    fontSize: 11,
    letterSpacing: 2.2,
    textTransform: 'uppercase',
  },
  credit: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  creditBy: {
    fontFamily: 'Manrope_600SemiBold',
    fontSize: 10,
    letterSpacing: 0.6,
  },
  creditName: {
    marginTop: 3,
    fontFamily: 'Manrope_700Bold',
    fontSize: 11,
    letterSpacing: 2.4,
    color: BRAND_COLORS.saffron,
  },
});
