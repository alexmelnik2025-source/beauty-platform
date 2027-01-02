import { Platform } from 'react-native';
import { joinCopy, MAX_PARTS, readHead, splitCopy } from './visitCopyParts';
import type { CopyStore } from './visitMemory';

const KEY = 'beauty.visits.copy';
const partKey = (index: number) => `${KEY}.${index}`;

// Each write waits for the one before it: a slow save must not land after the erasing.
let pending: Promise<unknown> = Promise.resolve();
function inOrder<T>(work: () => Promise<T>, otherwise: T): Promise<T> {
  const result = pending.then(work).catch(() => otherwise);
  pending = result;
  return result;
}

const secure = () => import('expo-secure-store');

/**
 * The copy of the upcoming visits: in the iPhone Keychain / Android Keystore like the session —
 * encrypted and out of backups, with no new module — in parts, as one value holds about 2 KB.
 * The web preview keeps it in the browser.
 */
export const visitCopyStore: CopyStore = {
  get: () =>
    inOrder(async () => {
      if (Platform.OS === 'web') return globalThis.localStorage?.getItem(KEY) ?? null;
      const { getItemAsync } = await secure();
      const head = readHead(await getItemAsync(KEY));
      if (!head) return null;
      const keys = Array.from({ length: head.count }, (_, i) => partKey(i));
      return joinCopy(head.stamp, await Promise.all(keys.map((key) => getItemAsync(key))));
    }, null),
  set: (text) =>
    inOrder(async () => {
      if (Platform.OS === 'web') {
        globalThis.localStorage?.setItem(KEY, text);
        return;
      }
      const copy = splitCopy(text, Date.now().toString(36));
      if (!copy) return;
      const { setItemAsync } = await secure();
      for (const [i, part] of copy.parts.entries()) await setItemAsync(partKey(i), part);
      await setItemAsync(KEY, copy.head);
    }, undefined),
  clear: () =>
    inOrder(async () => {
      if (Platform.OS === 'web') {
        globalThis.localStorage?.removeItem(KEY);
        return;
      }
      const { deleteItemAsync } = await secure();
      const keys = [KEY, ...Array.from({ length: MAX_PARTS }, (_, i) => partKey(i))];
      // One key that cannot be erased does not keep the others.
      await Promise.allSettled(keys.map((key) => deleteItemAsync(key)));
    }, undefined),
};
