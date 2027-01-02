import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { firstLocale, pickLocale } from './i18n';
import type { Locale, TokenStore } from './api';
import { isTheme, type ThemeName } from './palette';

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
let pendingWrite = Promise.resolve(true);

async function readPreference(key: string) {
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(key);
  // A screen can reopen before its queued preference changes reach SecureStore.
  await pendingWrite;
  return SecureStore.getItemAsync(key);
}

export async function readLocale(): Promise<Locale> {
  try {
    const saved = await readPreference(localeKey);
    return saved ? pickLocale(saved) : firstLocale();
  } catch {
    return firstLocale();
  }
}

function writePreference(key: string, value: string | null): Promise<boolean> {
  if (Platform.OS === 'web') {
    try {
      const storage = globalThis.localStorage;
      if (!storage) return Promise.resolve(false);
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
      return Promise.resolve(true);
    } catch {
      return Promise.resolve(false);
    }
  }
  pendingWrite = pendingWrite.then(async () => {
    try {
      if (value === null) await SecureStore.deleteItemAsync(key);
      else await SecureStore.setItemAsync(key, value);
      return true;
    } catch {
      return false;
    }
  });
  return pendingWrite;
}

export function saveLocale(locale: Locale) {
  return writePreference(localeKey, locale);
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

export async function saveOwnCalendar(userId: string, locationId: string, own: boolean) {
  const key = ownCalendarKey(userId, locationId);
  const choice = { own };
  unsavedCalendars.set(key, choice);
  const saved = await writePreference(key, own ? '1' : null);
  if (saved && unsavedCalendars.get(key) === choice) unsavedCalendars.delete(key);
  return saved;
}

/** The week kept open above the calendar, for each person on this device. */
const pinnedWeekKey = (userId: string) => `beauty.business.pinnedWeek.${userId}`;
const pinnedWeeks = new Map<string, boolean>();

/** The choice of this session at once; undefined until the device has been asked. */
export const knownPinnedWeek = (userId: string | null) =>
  userId ? pinnedWeeks.get(userId) : undefined;

export async function readPinnedWeek(userId: string): Promise<boolean> {
  let saved = false;
  try {
    saved = (await readPreference(pinnedWeekKey(userId))) === '1';
  } catch {
    // An unreadable choice starts with the low header.
  }
  const chosen = pinnedWeeks.get(userId);
  if (chosen !== undefined) return chosen;
  pinnedWeeks.set(userId, saved);
  return saved;
}

export function savePinnedWeek(userId: string, pinned: boolean) {
  pinnedWeeks.set(userId, pinned);
  return writePreference(pinnedWeekKey(userId), pinned ? '1' : null);
}

/** The colours each person chose on this device; another person on the same phone has their own. */
const themeKey = (userId: string) => `beauty.business.theme.${userId}`;
/** The colours of whoever is signed in now: the first paint, before the server names the person. */
const openThemeKey = 'beauty.business.theme';

/** Read at once, so that a dark theme does not start with a white flash. */
function readThemeNow(key: string): ThemeName {
  try {
    const saved =
      Platform.OS === 'web' ? globalThis.localStorage?.getItem(key) : SecureStore.getItem(key);
    return isTheme(saved) ? saved : 'Classic';
  } catch {
    return 'Classic';
  }
}

export const readOpenTheme = () => readThemeNow(openThemeKey);

export async function readTheme(userId: string): Promise<ThemeName> {
  try {
    const saved = await readPreference(themeKey(userId));
    return isTheme(saved) ? saved : 'Classic';
  } catch {
    return 'Classic';
  }
}

/** `null`: nobody is signed in, the next person starts with their own colours. */
export function saveOpenTheme(theme: ThemeName | null) {
  return writePreference(openThemeKey, theme === 'Classic' ? null : theme);
}

export async function saveTheme(userId: string, theme: ThemeName) {
  const saved = writePreference(themeKey(userId), theme);
  void saveOpenTheme(theme);
  return saved;
}

const setupKey = (userId: string, locationId: string) =>
  `beauty.business.setupHidden.${userId}.${locationId}`;

export async function readSetupHidden(userId: string, locationId: string) {
  try {
    return (await readPreference(setupKey(userId, locationId))) === '1';
  } catch {
    return false;
  }
}

export function hideSetup(userId: string, locationId: string) {
  return writePreference(setupKey(userId, locationId), '1');
}

// SecureStore cannot enumerate keys. Remember only this user's salon keys, never field values.
export async function reconcileNativeDrafts(prefix: string, allowed: string[]) {
  try {
    const index = prefix + 'locations';
    const raw = await SecureStore.getItemAsync(index);
    const previous: unknown = raw && JSON.parse(raw);
    if (Array.isArray(previous)) {
      for (const key of previous) {
        if (typeof key === 'string' && key.startsWith(prefix) && !allowed.includes(key)) {
          await SecureStore.deleteItemAsync(key);
        }
      }
    }
    const next = JSON.stringify(allowed);
    if (next !== raw) await SecureStore.setItemAsync(index, next);
  } catch {
    // A locked device must not replace the previous list before cleanup can be retried.
  }
}
