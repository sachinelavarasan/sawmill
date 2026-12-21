/**
 * The people who use this phone, in offline mode (lib/offline-mode.ts): one shared mill, each
 * person with their own name, PIN (lib/pin-store.ts, under their id) and language. Kept in the
 * secure store; a person stands in for the server's profile (lib/api.ts `Profile`).
 *
 *   admin   set the phone up (onboarding): adds and removes people, resets their PINs, makes a new
 *           recovery code. Role OWNER.
 *   worker  Wood In and Wood Out, like the admin; any record may be changed (each change says who).
 *           Role ACCOUNTANT.
 *
 * Forgot PIN: a worker's is reset by an admin (People). An admin's with the recovery code shown
 * once at setup — only its salted hash is kept, so a lost code can't be read back.
 *
 * The first person keeps the fixed id the single-person version used (LOCAL_USER_ID), so a phone
 * set up before this opens as before: that person becomes the admin, their PIN and records stay.
 */
import { Permission, Role } from '@timbertrail/shared';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import type { Profile } from './api';
import { hashPin, newLockConfig, writeLockConfig } from './pin-store';

const OLD_KEY = 'timbertrail_offline_profile';
const KEY = 'timbertrail_offline_mill';
/** The first person on the phone (the admin who set it up), and the shared mill database's name. */
export const LOCAL_USER_ID = 'offline-owner';

export type PersonRole = 'admin' | 'worker';
export interface Person {
  id: string;
  name: string;
  role: PersonRole;
  language: string;
  /** removed people stay (their name is on records) but can't sign in */
  active: boolean;
  createdAt: string;
}
interface MillConfig {
  millName: string;
  people: Person[];
  /** the admin recovery code: salted hash only */
  recovery: { salt: string; hash: string } | null;
  /** who signed in last: offered first on the lock screen */
  lastPersonId: string | null;
}

let config: MillConfig | null = null;
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

async function load(): Promise<MillConfig | null> {
  if (loaded) return config;
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    if (raw) config = JSON.parse(raw) as MillConfig;
    else {
      // set up before people: that one person becomes the admin
      const old = await SecureStore.getItemAsync(OLD_KEY);
      if (old) {
        const o = JSON.parse(old) as { name: string; millName: string; preferredLanguage: string };
        config = {
          millName: o.millName,
          people: [{ id: LOCAL_USER_ID, name: o.name, role: 'admin', language: o.preferredLanguage, active: true, createdAt: new Date().toISOString() }],
          recovery: null,
          lastPersonId: LOCAL_USER_ID,
        };
        await save(config);
      }
    }
  } catch {
    config = null;
  }
  loaded = true;
  emit();
  return config;
}

async function save(c: MillConfig) {
  config = c;
  await SecureStore.setItemAsync(KEY, JSON.stringify(c));
  emit();
}

function mustConfig(): MillConfig {
  if (!config) throw new Error('This phone is not set up');
  return config;
}

const toProfile = (c: MillConfig, p: Person): Profile => ({
  id: p.id,
  name: p.name,
  username: '',
  role: p.role === 'admin' ? Role.OWNER : Role.ACCOUNTANT,
  preferredLanguage: p.language,
  uiMode: 'simple',
  mill: { id: 'offline-mill', name: c.millName, code: '' },
  // workers do the same work as the admin; only People (isAdmin) differs
  permissions: Object.values(Permission),
});

/** Recovery codes: 8 letters/digits that can't be mistaken for each other, shown as ABCD-2345. */
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeRecoveryCode(): string {
  const bytes = Crypto.getRandomBytes(8);
  const c = Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}
const cleanCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
async function recoveryFor(code: string) {
  const salt = Crypto.randomUUID();
  return { salt, hash: await hashPin(salt, cleanCode(code)) };
}

export const isAdmin = (p: { role: string } | null | undefined) => p?.role === Role.OWNER;

export const localProfile = {
  /** the person who signed in last (the lock screen asks for their PIN, or lets another choose) */
  restore: async (): Promise<Profile | null> => {
    const c = await load();
    if (!c) return null;
    const live = c.people.filter((p) => p.active);
    const p = live.find((x) => x.id === c.lastPersonId) ?? live.find((x) => x.role === 'admin') ?? live[0];
    return p ? toProfile(c, p) : null;
  },
  /** onboarding: the mill and its admin; `recoveryCode` was shown to them to write down */
  create: async (name: string, millName: string, language: string, recoveryCode: string): Promise<Profile> => {
    const admin: Person = { id: LOCAL_USER_ID, name: name.trim(), role: 'admin', language, active: true, createdAt: new Date().toISOString() };
    const c: MillConfig = { millName: millName.trim(), people: [admin], recovery: await recoveryFor(recoveryCode), lastPersonId: admin.id };
    loaded = true;
    await save(c);
    return toProfile(c, admin);
  },
  profileOf: (personId: string): Profile | null => {
    const p = config?.people.find((x) => x.id === personId && x.active);
    return config && p ? toProfile(config, p) : null;
  },
  signedIn: async (personId: string) => {
    if (config && config.lastPersonId !== personId) await save({ ...config, lastPersonId: personId });
  },
  setLanguage: async (personId: string, lang: string) => {
    const c = mustConfig();
    await save({ ...c, people: c.people.map((p) => (p.id === personId ? { ...p, language: lang } : p)) });
  },
};

/** People: the admin's screen (app/(app)/people.tsx) and the lock screen's list. */
export const people = {
  /** a new person with their PIN */
  add: async (name: string, role: PersonRole, pin: string, language: string): Promise<Person> => {
    const c = mustConfig();
    const n = name.trim();
    if (n.length < 2) throw new Error('Type the name');
    if (c.people.some((p) => p.active && p.name.toLowerCase() === n.toLowerCase())) throw new Error('Someone with this name is already on the phone');
    const p: Person = { id: `p-${Crypto.randomUUID()}`, name: n, role, language, active: true, createdAt: new Date().toISOString() };
    await writeLockConfig(p.id, await newLockConfig(pin));
    await save({ ...c, people: [...c.people, p] });
    return p;
  },
  setRole: async (personId: string, role: PersonRole) => {
    const c = mustConfig();
    if (role === 'worker' && c.people.filter((p) => p.active && p.role === 'admin' && p.id !== personId).length === 0) throw new Error('The phone needs at least one admin');
    await save({ ...c, people: c.people.map((p) => (p.id === personId ? { ...p, role } : p)) });
  },
  /** can't sign in any more; their name stays on what they entered */
  remove: async (personId: string) => {
    const c = mustConfig();
    const p = c.people.find((x) => x.id === personId);
    if (!p) return;
    if (p.role === 'admin' && c.people.filter((x) => x.active && x.role === 'admin').length <= 1) throw new Error('The phone needs at least one admin');
    await writeLockConfig(personId, null);
    await save({ ...c, people: c.people.map((x) => (x.id === personId ? { ...x, active: false } : x)) });
  },
  /** a new PIN for someone (an admin resetting it, or the admin after the recovery code) */
  setPin: async (personId: string, pin: string) => {
    await writeLockConfig(personId, await newLockConfig(pin));
  },
  /** a fresh recovery code (the old one stops working); show it once */
  newRecoveryCode: async (): Promise<string> => {
    const c = mustConfig();
    const code = makeRecoveryCode();
    await save({ ...c, recovery: await recoveryFor(code) });
    return code;
  },
  checkRecoveryCode: async (code: string): Promise<boolean> => {
    const r = config?.recovery;
    return !!r && (await hashPin(r.salt, cleanCode(code))) === r.hash;
  },
  hasRecoveryCode: () => !!config?.recovery,
};

const snapshot = () => config;
/** The phone's people (all, removed ones too) and the mill name, kept current. */
export function useMillPeople(): { people: Person[]; millName: string; hasRecovery: boolean } {
  const c = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    snapshot,
    snapshot,
  );
  return { people: c?.people ?? [], millName: c?.millName ?? '', hasRecovery: !!c?.recovery };
}

// ───────── offline-first (lib/offline-mode.ts LOCAL_FIRST) ─────────

const CACHE_KEY = 'timbertrail_profile_cache';

/**
 * The signed-in person's profile as last given by the server, so a phone with a saved login opens
 * without signal. Only who they are and what they may do — nothing financial.
 */
export const profileCache = {
  save: (p: Profile) => SecureStore.setItemAsync(CACHE_KEY, JSON.stringify(p)).catch(() => undefined),
  read: async (): Promise<Profile | null> => {
    try {
      const raw = await SecureStore.getItemAsync(CACHE_KEY);
      return raw ? (JSON.parse(raw) as Profile) : null;
    } catch {
      return null;
    }
  },
  clear: () => SecureStore.deleteItemAsync(CACHE_KEY).catch(() => undefined),
};
