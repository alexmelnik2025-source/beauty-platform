import * as SecureStore from 'expo-secure-store';
import { clearSavedProducts } from './savedProductStorage';
import { Platform } from 'react-native';
import type { Locale, TokenStore } from './api';
import type { SearchSubject } from './offers';
import { parseRecent, type RecentSalon } from './recent';
import { parseHistory } from './searchHistory';

const KEY = 'beauty.client.session';

function savedToken(value: string | null | undefined): string | null {
  return value?.trim() ? value : null;
}

/**
 * The client's session token (90 days): in the iPhone Keychain / Android Keystore. The web
 * preview (used by the e2e test for screenshots) has no Keychain, so it keeps it in the browser.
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
          if (!value) await clearSavedProducts();
          try {
            if (value) globalThis.localStorage?.setItem(KEY, value);
            else globalThis.localStorage?.removeItem(KEY);
          } catch {
            // Private mode: the client signs in again next time.
          }
        },
      }
    : {
        get: async () => savedToken(await SecureStore.getItemAsync(KEY)),
        async set(value) {
          if (value) return SecureStore.setItemAsync(KEY, value);
          await SecureStore.deleteItemAsync(KEY);
          await clearSavedProducts();
        },
      };

let languageWrite = Promise.resolve();
const LANGUAGES_KEY = 'beauty.catalog.languages';

/** Task 192: the languages chosen in the catalogue last time, kept on this device. */
export const catalogLanguagesStore = {
  async get(): Promise<string[]> {
    try {
      if (Platform.OS !== 'web') await languageWrite;
      const raw =
        Platform.OS === 'web'
          ? (globalThis.localStorage?.getItem(LANGUAGES_KEY) ?? null)
          : await SecureStore.getItemAsync(LANGUAGES_KEY);
      const saved: unknown = JSON.parse(raw ?? '[]');
      return Array.isArray(saved)
        ? saved.filter((x): x is string => typeof x === 'string' && x.trim() !== '')
        : [];
    } catch {
      return [];
    }
  },
  async set(codes: string[]): Promise<void> {
    try {
      const value = JSON.stringify(codes);
      if (Platform.OS === 'web') globalThis.localStorage?.setItem(LANGUAGES_KEY, value);
      else {
        // Rapid changes must reach native storage in selection order, even after a failure.
        languageWrite = languageWrite
          .then(() => SecureStore.setItemAsync(LANGUAGES_KEY, value))
          .catch(() => {});
        await languageWrite;
      }
    } catch {
      // Private mode or no storage: the choice is just not remembered.
    }
  },
};

const RECENT_KEY = 'beauty.catalog.recent';
let recentWrite = Promise.resolve();

async function writeRecent(list: RecentSalon[]) {
  const value = JSON.stringify(list);
  if (Platform.OS === 'web') {
    globalThis.localStorage.setItem(RECENT_KEY, value);
    return;
  }
  // Serialize writes, but let the caller observe its own failure.
  const write = recentWrite.then(() => SecureStore.setItemAsync(RECENT_KEY, value));
  recentWrite = write.catch(() => undefined);
  await write;
}

/** Task 402: "Ostatnio oglądane" — the salons opened last on this device (nothing is sent). */
export const recentSalonsStore = {
  async get(): Promise<RecentSalon[]> {
    try {
      if (Platform.OS !== 'web') await recentWrite;
      return parseRecent(
        Platform.OS === 'web'
          ? (globalThis.localStorage?.getItem(RECENT_KEY) ?? null)
          : await SecureStore.getItemAsync(RECENT_KEY),
      );
    } catch {
      return [];
    }
  },
  // Automatic history updates are best effort. Explicit clears need confirmation.
  set: (list: RecentSalon[]) => writeRecent(list).catch(() => undefined),
  clear: () => writeRecent([]),
};

const SEARCHES_KEY = 'beauty.search.history';
let searchWrite = Promise.resolve();

async function writeSearches(list: SearchSubject[]) {
  const value = JSON.stringify(list);
  if (Platform.OS === 'web') {
    globalThis.localStorage.setItem(SEARCHES_KEY, value);
    return;
  }
  const write = searchWrite.then(() => SecureStore.setItemAsync(SEARCHES_KEY, value));
  searchWrite = write.catch(() => undefined);
  await write;
}

/** "Ostatnie wyszukiwania": what was looked for on this phone (nothing is sent). */
export const searchHistoryStore = {
  async get(): Promise<SearchSubject[]> {
    try {
      if (Platform.OS !== 'web') await searchWrite;
      return parseHistory(
        Platform.OS === 'web'
          ? globalThis.localStorage?.getItem(SEARCHES_KEY)
          : await SecureStore.getItemAsync(SEARCHES_KEY),
      );
    } catch {
      return [];
    }
  },
  // Remembering is best effort. An explicit "Clear" needs confirmation.
  set: (list: SearchSubject[]) => writeSearches(list).catch(() => undefined),
  clear: () => writeSearches([]),
};

export const bookingRulesStore = {
  async accepted(personId: string, slug: string) {
    const key = `beauty.booking.rules.${personId}.${slug}`;
    try {
      return (
        (Platform.OS === 'web'
          ? globalThis.localStorage?.getItem(key)
          : await SecureStore.getItemAsync(key)) === '1'
      );
    } catch {
      return false;
    }
  },
  async remember(personId: string, slug: string) {
    const key = `beauty.booking.rules.${personId}.${slug}`;
    try {
      if (Platform.OS === 'web') globalThis.localStorage?.setItem(key, '1');
      else await SecureStore.setItemAsync(key, '1');
    } catch {
      /* Ask again if storage is unavailable. */
    }
  },
};

/** Task A20L: requests about the Market basket that may have to be repeated after a restart. */
export type SavedMerge = {
  personId: string;
  mergeId: string;
  items: { marketOfferId: string; quantity: number }[];
};
export type SavedOrder = { personId: string; key: string; version: string; locale: Locale };

function savedRequest<T extends { personId: string }>(key: string) {
  // A failed write must shadow stale storage until the next successful save or clear.
  let fallback: string | null | undefined;
  let pending: Promise<unknown> = Promise.resolve();
  // Writes keep their order: a slow save must not overtake the removal that follows it.
  const next = <R>(work: () => Promise<R>, otherwise: R) => {
    const result = pending.then(work).catch(() => otherwise);
    pending = result;
    return result;
  };
  return {
    /** Another person's request is never repeated. */
    get: (personId: string) =>
      next<T | undefined>(async () => {
        const raw =
          fallback !== undefined
            ? fallback
            : Platform.OS === 'web'
              ? globalThis.localStorage?.getItem(key)
              : await SecureStore.getItemAsync(key);
        const saved = JSON.parse(raw ?? 'null') as T | null;
        return saved?.personId === personId ? saved : undefined;
      }, undefined),
    // Without storage the request can still be repeated until the app is closed.
    set: (value: T | null) =>
      next(async () => {
        const text = value && JSON.stringify(value);
        fallback = text;
        if (Platform.OS === 'web') {
          const storage = globalThis.localStorage;
          if (!storage) return;
          if (text) storage.setItem(key, text);
          else storage.removeItem(key);
        } else if (text) await SecureStore.setItemAsync(key, text);
        else await SecureStore.deleteItemAsync(key);
        fallback = undefined;
      }, undefined),
  };
}
export const marketRequests = {
  merge: savedRequest<SavedMerge>('beauty.market.merge'),
  order: savedRequest<SavedOrder>('beauty.market.order'),
};
