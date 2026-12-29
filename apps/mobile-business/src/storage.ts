import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { pickLocale } from './i18n';
import type { Locale, TokenStore } from './api';

const KEY = 'beauty.business.refreshToken';

// Refresh tokens use the URL-safe alphabet. A damaged entry starts a signed-out session.
function savedToken(value: string | null | undefined): string | null {
  return value && !/[^A-Za-z0-9_-]/.test(value) ? value : null;
}

/**
 * The refresh token: in the iPhone Keychain / Android Keystore. The web preview (used by the
 * e2e test for screenshots) has no Keychain, so it keeps the token in the browser instead.
 */
export const tokenStore: TokenStore =
  Platform.OS === 'web'
    ? {
        async get() {
          try {
            return savedToken(globalThis.localStorage?.getItem(KEY));
          } catch {
            return null;
          }
        },
        async set(value) {
          try {
            if (value) globalThis.localStorage?.setItem(KEY, value);
            else globalThis.localStorage?.removeItem(KEY);
          } catch {
            // Private mode: the person signs in again next time.
          }
        },
      }
    : {
        get: async () => savedToken(await SecureStore.getItemAsync(KEY)),
        set: (value) =>
          value ? SecureStore.setItemAsync(KEY, value) : SecureStore.deleteItemAsync(KEY),
      };

const localeKey = 'beauty.business.locale';
let pendingWrite = Promise.resolve();

async function readPreference(key: string) {
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(key);
  // A screen can reopen before its queued preference changes reach SecureStore.
  await pendingWrite;
  return SecureStore.getItemAsync(key);
}

export async function readLocale(): Promise<Locale> {
  try {
    return pickLocale(await readPreference(localeKey));
  } catch {
    return 'pl';
  }
}

export function saveLocale(locale: Locale): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      globalThis.localStorage?.setItem(localeKey, locale);
    } catch {
      // Storage can be blocked. Keep the selection for this session.
    }
    return Promise.resolve();
  }
  pendingWrite = pendingWrite
    .then(() => SecureStore.setItemAsync(localeKey, locale))
    .catch(() => {});
  return pendingWrite;
}

/**
 * A specialist's "My calendar" choice on this device. The key holds the person and the salon, so
 * another person who signs in on the same phone starts with everyone.
 */
const ownCalendarKey = (userId: string, locationId: string) =>
  `beauty.business.ownCalendar.${userId}.${locationId}`;

// Keep pending and failed choices across screen remounts until persistence succeeds.
const unsavedCalendars = new Map<string, { own: boolean }>();

export async function readOwnCalendar(userId: string, locationId: string): Promise<boolean> {
  const key = ownCalendarKey(userId, locationId);
  const pending = unsavedCalendars.get(key);
  if (pending) return pending.own;
  try {
    return (await readPreference(key)) === '1';
  } catch {
    return false;
  }
}

export function saveOwnCalendar(userId: string, locationId: string, own: boolean): Promise<void> {
  const key = ownCalendarKey(userId, locationId);
  const choice = { own };
  unsavedCalendars.set(key, choice);
  const saved = () => {
    if (unsavedCalendars.get(key) === choice) unsavedCalendars.delete(key);
  };
  if (Platform.OS === 'web') {
    try {
      const storage = globalThis.localStorage;
      if (storage) {
        if (own) storage.setItem(key, '1');
        else storage.removeItem(key);
        saved();
      }
    } catch {
      // Storage can be blocked. Keep the selection for this session.
    }
    return Promise.resolve();
  }
  pendingWrite = pendingWrite
    .then(() => (own ? SecureStore.setItemAsync(key, '1') : SecureStore.deleteItemAsync(key)))
    .then(saved)
    .catch(() => {});
  return pendingWrite;
}
