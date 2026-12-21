/**
 * App lock: a 4-digit PIN (and optionally the phone's fingerprint) instead of the
 * password, for staying signed in on a yard phone.
 *
 *  - Each person sets their own PIN on this phone (Settings → App lock). It is kept as a salted
 *    SHA-256 hash in the secure store under that person's id — never the PIN itself, never sent
 *    to the server. On a shared phone everyone has their own.
 *  - The app locks when it is opened with a saved login, and after 3 minutes in the background.
 *    Not straight after a password sign-in.
 *  - Unlock: the PIN, or fingerprint if turned on. "Use password instead" signs out (the password
 *    always works). Five wrong PINs in a row also sign out.
 *
 * Offline mode with several people on one phone (lib/local-profile.ts): the lock screen lists them;
 * a person taps their name and enters their own PIN (`unlockAs`), which signs them in. "Switch
 * person" locks the app (`lockNow`) so the next person can choose themselves.
 *
 * Fingerprint caveat: Android accepts ANY fingerprint saved on the phone, so on a shared phone
 * the setup screen recommends the PIN alone.
 */
import * as LocalAuthentication from 'expo-local-authentication';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { LOCAL_FIRST, LOCAL_ONLY } from './offline-mode';
import { hashPin, type LockConfig, newLockConfig, readLockConfig as readConfig, writeLockConfig } from './pin-store';
import { useSession } from './session';

export const PIN_LENGTH = 4;
export const MAX_TRIES = 5;
const LOCK_AFTER_MS = 3 * 60_000;
/**
 * Offline-first: after MAX_TRIES wrong PINs, a wait instead of signing out — signing in again needs
 * the server, and the phone may have no signal for days.
 */
const WAIT_NOT_SIGN_OUT = LOCAL_ONLY || LOCAL_FIRST;
export const WAIT_AFTER_TRIES_MS = 30_000;

/** Does this phone have a fingerprint reader with a fingerprint saved? */
export async function biometricAvailable(): Promise<boolean> {
  try {
    const kinds = await LocalAuthentication.supportedAuthenticationTypesAsync();
    if (!kinds.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) return false;
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  } catch {
    return false;
  }
}

interface AppLock {
  /** a PIN is set for the signed-in person */
  enabled: boolean;
  biometric: boolean;
  /** the lock screen is showing */
  locked: boolean;
  /** still reading this person's lock setting at start-up (show nothing yet) */
  checking: boolean;
  /** wrong PINs so far on this lock screen */
  tries: number;
  /** offline mode: no PIN is taken before this time (ms), after too many wrong ones */
  blockedUntil: number;
  enable: (pin: string, biometric: boolean) => Promise<void>;
  setBiometric: (on: boolean) => Promise<void>;
  disable: () => Promise<void>;
  /** true = unlocked. After MAX_TRIES wrong ones the person is signed out. */
  unlockWithPin: (pin: string) => Promise<boolean>;
  unlockWithBiometric: (prompt: string, cancel: string) => Promise<boolean>;
  /** confirm the current PIN (to turn the lock off or change it) without touching the lock state */
  checkPin: (pin: string) => Promise<boolean>;
  /** shared phone: this person's PIN; right → they are signed in and the app opens */
  unlockAs: (personId: string, pin: string) => Promise<boolean>;
  /** shared phone: show the lock now (Switch person) */
  lockNow: () => void;
  /** a new PIN for anyone (admin reset, recovery code); the signed-in person's lock is updated too */
  setPinFor: (personId: string, pin: string) => Promise<void>;
}

const Ctx = createContext<AppLock | null>(null);

export function AppLockProvider({ children }: { children: ReactNode }) {
  const { user, booting, logout, switchLocal } = useSession();
  const userId = user?.id ?? null;
  const [config, setConfig] = useState<LockConfig | null>(null);
  const [locked, setLocked] = useState(false);
  const [checking, setChecking] = useState(true);
  const [tries, setTries] = useState(0);
  const [blockedUntil, setBlockedUntil] = useState(0);
  /** the fingerprint prompt itself can send the app to the background: don't count that */
  const authenticating = useRef(false);
  const backgroundSince = useRef<number | null>(null);
  /** whether this session came from a saved login at start-up (lock) or a password just typed (don't) */
  const restored = useRef<boolean | null>(null);

  // Read this person's setting whenever who is signed in changes.
  useEffect(() => {
    if (booting) return;
    if (restored.current === null) restored.current = !!userId; // signed in already at start-up
    if (!userId) {
      setConfig(null);
      setLocked(false);
      setChecking(false);
      return;
    }
    let live = true;
    const fromSavedLogin = restored.current === true;
    restored.current = false; // later sign-ins on this run are password sign-ins
    setChecking(true);
    void readConfig(userId).then((c) => {
      if (!live) return;
      setConfig(c);
      setLocked(!!c && fromSavedLogin);
      setTries(0);
      setChecking(false);
    });
    return () => {
      live = false;
    };
  }, [userId, booting]);

  // Lock again after a while in the background.
  useEffect(() => {
    if (!config) return;
    const sub = AppState.addEventListener('change', (s) => {
      if (authenticating.current) return;
      if (s === 'background') backgroundSince.current = Date.now();
      else if (s === 'active') {
        const since = backgroundSince.current;
        backgroundSince.current = null;
        if (since && Date.now() - since >= LOCK_AFTER_MS) {
          setTries(0);
          setLocked(true);
        }
      }
    });
    return () => sub.remove();
  }, [config]);

  const save = useCallback(
    async (c: LockConfig | null) => {
      if (!userId) return;
      await writeLockConfig(userId, c);
      setConfig(c);
    },
    [userId],
  );

  const checkPin = useCallback(async (pin: string) => !!config && (await hashPin(config.salt, pin)) === config.hash, [config]);

  const value = useMemo<AppLock>(
    () => ({
      enabled: !!config,
      biometric: !!config?.biometric,
      locked: locked && !!config,
      checking,
      tries,
      blockedUntil,
      enable: async (pin, biometric) => {
        await save(await newLockConfig(pin, biometric));
      },
      setBiometric: async (on) => {
        if (config) await save({ ...config, biometric: on });
      },
      disable: () => save(null),
      checkPin,
      unlockWithPin: async (pin) => {
        if (Date.now() < blockedUntil) return false;
        if (await checkPin(pin)) {
          setTries(0);
          setLocked(false);
          return true;
        }
        const next = tries + 1;
        setTries(next);
        if (next >= MAX_TRIES && WAIT_NOT_SIGN_OUT) {
          setTries(0);
          setBlockedUntil(Date.now() + WAIT_AFTER_TRIES_MS);
        } else if (next >= MAX_TRIES) {
          setLocked(false);
          await logout(); // the password is the way back in
        }
        return false;
      },
      unlockAs: async (personId, pin) => {
        if (Date.now() < blockedUntil) return false;
        const c = personId === userId ? config : await readConfig(personId);
        if (c && (await hashPin(c.salt, pin)) === c.hash) {
          setTries(0);
          // another person: sign them in (their lock setting is read for them; the app opens)
          if (personId !== userId) await switchLocal(personId);
          setLocked(false);
          return true;
        }
        const next = tries + 1;
        setTries(next);
        if (next >= MAX_TRIES) {
          setTries(0);
          setBlockedUntil(Date.now() + WAIT_AFTER_TRIES_MS);
        }
        return false;
      },
      lockNow: () => {
        setTries(0);
        setLocked(true);
      },
      setPinFor: async (personId, pin) => {
        const c = await newLockConfig(pin, personId === userId ? !!config?.biometric : false);
        await writeLockConfig(personId, c);
        if (personId === userId) setConfig(c);
      },
      unlockWithBiometric: async (promptMessage, cancelLabel) => {
        if (!config?.biometric) return false;
        authenticating.current = true;
        try {
          // the PIN pad is right there, so no device-PIN fallback inside the prompt
          // 'strong' = fingerprint-class sensors only, never the camera face unlock most Android phones offer
          const r = await LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel, disableDeviceFallback: true, biometricsSecurityLevel: 'strong' });
          if (r.success) {
            setTries(0);
            setLocked(false);
          }
          return r.success;
        } catch {
          return false;
        } finally {
          authenticating.current = false;
        }
      },
    }),
    [config, locked, checking, tries, blockedUntil, save, checkPin, logout, userId, switchLocal],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppLock() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useAppLock outside AppLockProvider');
  return ctx;
}
