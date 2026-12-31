import { useCallback, useEffect, useReducer } from 'react';
import { Platform } from 'react-native';

const key = 'beauty.market.saved';
let pending = Promise.resolve();

type SavedState = { ids: string[]; loaded: boolean; dirty: boolean };

function toggleId(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];
}

// Until storage responds, ids records the toggles to replay over the stored list.
export function savedReducer(
  state: SavedState,
  action: { toggle: string } | { load: unknown },
): SavedState {
  if ('toggle' in action) {
    const ids = toggleId(state.ids, action.toggle);
    // Before hydration, a second tap cancels the pending change and its write.
    return { ...state, ids, dirty: state.loaded || ids.length > 0 };
  }
  if (state.loaded) return state;
  const list = Array.isArray(action.load) ? action.load : [];
  const stored = new Set<string>();
  for (const id of list) {
    const value = typeof id === 'string' ? id.trim() : '';
    if (value) stored.add(value);
  }
  return { ...state, loaded: true, ids: state.ids.reduce(toggleId, [...stored]) };
}

// Product hearts belong to this device. The client favorites API stores salons only.
export function useSavedProducts() {
  const [{ ids, loaded, dirty }, dispatch] = useReducer(savedReducer, {
    ids: [],
    loaded: false,
    dirty: false,
  });
  const toggle = useCallback((id: string) => dispatch({ toggle: id }), []);
  useEffect(() => {
    let live = true;
    async function read() {
      await pending;
      const raw =
        Platform.OS === 'web'
          ? globalThis.localStorage?.getItem(key)
          : await (await import('expo-secure-store')).getItemAsync(key);
      return JSON.parse(raw ?? '[]') as unknown;
    }
    void read()
      .catch(() => [])
      .then((list) => {
        if (live) dispatch({ load: list });
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!loaded || !dirty) return;
    pending = pending
      .then(async () => {
        const value = JSON.stringify(ids);
        if (Platform.OS === 'web') globalThis.localStorage?.setItem(key, value);
        else await (await import('expo-secure-store')).setItemAsync(key, value);
      })
      .catch(() => {
        /* Keep the list in memory when storage is disabled. */
      });
  }, [ids, loaded, dirty]);
  return { ids, toggle };
}
