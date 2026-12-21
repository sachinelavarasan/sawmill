/**
 * Keeps the native launch splash in the app's own theme (see android/…/SplashThemeModule.kt).
 * Android only; a no-op elsewhere and in builds made before this module existed.
 */
import { requireOptionalNativeModule } from 'expo';

type Theme = 'light' | 'dark' | 'system';
const native = requireOptionalNativeModule<{ setTheme(theme: Theme): void }>('SplashTheme');

/** 'system' hands the choice back to the phone's light/dark setting. */
export function setSplashTheme(theme: Theme) {
  try {
    native?.setTheme(theme);
  } catch {}
}
