import { useCallback, useEffect, useReducer } from 'react';
import { readGuestProducts, saveGuestProducts } from '../../savedProductStorage';

type SavedState = { ids: string[]; loaded: boolean; dirty: boolean };

function toggleId(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];
}

// Until storage responds, ids records the toggles to replay over the stored list.
export function savedReducer(
  state: SavedState,
  action: { toggle: string } | { load: unknown } | { reset: true },
): SavedState {
  if ('reset' in action) return { ids: [], loaded: false, dirty: false };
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

// Only guest hearts are persisted on the device.
export function useSavedProducts(enabled = true) {
  const [{ ids, loaded, dirty }, dispatch] = useReducer(savedReducer, {
    ids: [],
    loaded: false,
    dirty: false,
  });
  const toggle = useCallback((id: string) => dispatch({ toggle: id }), []);
  useEffect(() => {
    if (!enabled) {
      dispatch({ reset: true });
      return;
    }
    let live = true;
    void readGuestProducts()
      .catch(() => [])
      .then((list) => {
        if (live) dispatch({ load: list });
      });
    return () => {
      live = false;
    };
  }, [enabled]);
  useEffect(() => {
    if (enabled && loaded && dirty) void saveGuestProducts(ids);
  }, [enabled, ids, loaded, dirty]);
  return { ids, toggle };
}
