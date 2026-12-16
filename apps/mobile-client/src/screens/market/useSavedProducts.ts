import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

const key = 'beauty.market.saved';
let pending = Promise.resolve();

// Product hearts belong to this device. The client favorites API stores salons only.
export function useSavedProducts() {
  const [ids, setIds] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    async function read() {
      await pending;
      const raw =
        Platform.OS === 'web'
          ? globalThis.localStorage?.getItem(key)
          : await (await import('expo-secure-store')).getItemAsync(key);
      const list: unknown = JSON.parse(raw ?? '[]');
      return Array.isArray(list)
        ? list.filter((value): value is string => typeof value === 'string')
        : [];
    }
    void read()
      .catch(() => [])
      .then((list) => {
        if (live) setIds(list);
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!ids) return;
    pending = pending
      .then(async () => {
        const value = JSON.stringify(ids);
        if (Platform.OS === 'web') globalThis.localStorage?.setItem(key, value);
        else await (await import('expo-secure-store')).setItemAsync(key, value);
      })
      .catch(() => {
        /* Keep the list in memory when storage is disabled. */
      });
  }, [ids]);
  return {
    ids: ids ?? [],
    toggle: (id: string) =>
      setIds((current) =>
        current?.includes(id) ? current.filter((other) => other !== id) : [...(current ?? []), id],
      ),
  };
}
