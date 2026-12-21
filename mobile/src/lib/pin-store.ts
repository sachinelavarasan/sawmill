/**
 * Where the app-lock PIN lives (lib/app-lock.tsx): a salted SHA-256 hash in the secure store,
 * under the person's id — never the PIN itself, never sent anywhere. Its own module so offline
 * setup (lib/session.tsx) can save the first PIN before the lock provider exists.
 */
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

export interface LockConfig {
  salt: string;
  hash: string;
  biometric: boolean;
}

const keyFor = (userId: string) => `timbertrail_lock_${userId}`;
export const hashPin = (salt: string, pin: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${salt}:${pin}`);

export async function readLockConfig(userId: string): Promise<LockConfig | null> {
  try {
    const raw = await SecureStore.getItemAsync(keyFor(userId));
    return raw ? (JSON.parse(raw) as LockConfig) : null;
  } catch {
    return null;
  }
}

export async function writeLockConfig(userId: string, c: LockConfig | null) {
  if (c) await SecureStore.setItemAsync(keyFor(userId), JSON.stringify(c));
  else await SecureStore.deleteItemAsync(keyFor(userId));
}

/** A new PIN: fresh salt, hashed. */
export async function newLockConfig(pin: string, biometric = false): Promise<LockConfig> {
  const salt = Crypto.randomUUID();
  return { salt, hash: await hashPin(salt, pin), biometric };
}
