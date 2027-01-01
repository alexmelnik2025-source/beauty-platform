import { Platform } from 'react-native';

const KEY = 'beauty.catalog.recent.owner';
// Each write waits for the one before it.
let pending: Promise<unknown> = Promise.resolve();

function inOrder<T>(work: () => Promise<T>, otherwise: T): Promise<T> {
  const result = pending.then(work).catch(() => otherwise);
  pending = result;
  return result;
}

/**
 * Whose "Ostatnio oglądane" this device keeps. A session can end while the app is closed, so the
 * next sign-in cannot tell from memory whether the same client came back.
 */
export const recentOwner = {
  /** Takes the list over; true when it was somebody else's. */
  claim: (personId: string) =>
    inOrder(async () => {
      const before =
        Platform.OS === 'web'
          ? globalThis.localStorage?.getItem(KEY)
          : await (await import('expo-secure-store')).getItemAsync(KEY);
      if (before === personId) return false;
      if (Platform.OS === 'web') globalThis.localStorage?.setItem(KEY, personId);
      else await (await import('expo-secure-store')).setItemAsync(KEY, personId);
      return !!before;
    }, false),
  /** After signing out nobody owns the salons looked at next. */
  release: () =>
    inOrder(async () => {
      if (Platform.OS === 'web') globalThis.localStorage?.removeItem(KEY);
      else await (await import('expo-secure-store')).deleteItemAsync(KEY);
    }, undefined),
};
