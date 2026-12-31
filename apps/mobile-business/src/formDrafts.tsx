import {
  createContext,
  useCallback,
  useContext,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { Platform } from 'react-native';

type DraftEntry = { readonly value: unknown };
type DraftsState = ReadonlyMap<string, DraftEntry>;

export function readDraft<T>(entry: DraftEntry | undefined, initial: T): T {
  return entry ? (entry.value as T) : initial;
}

/** Each write has its own identity so a late save cannot discard a reopened editor. */
export function writeDraft<T>(
  drafts: DraftsState,
  key: string,
  initial: T,
  next: T | ((previous: T) => T),
): DraftsState {
  const previous = readDraft(drafts.get(key), initial);
  const value = typeof next === 'function' ? (next as (previous: T) => T)(previous) : next;
  return new Map(drafts).set(key, { value });
}

export function resetDraft(
  drafts: DraftsState,
  key: string,
  submitted: DraftEntry | undefined,
): DraftsState {
  if (!submitted || drafts.get(key) !== submitted) return drafts;
  const remaining = new Map(drafts);
  remaining.delete(key);
  return remaining;
}

export function clearDrafts(
  drafts: DraftsState,
  prefix: string,
  submitted: DraftsState = drafts,
): DraftsState {
  const remaining = new Map(drafts);
  for (const [key, entry] of submitted) {
    if (key.startsWith(prefix) && entry === drafts.get(key)) remaining.delete(key);
  }
  return remaining.size === drafts.size ? drafts : remaining;
}

export function createDraftStore() {
  return draftStore(new Map(), () => {});
}

function draftStore(entries: DraftsState, persist: (state: DraftsState) => void) {
  const listeners = new Map<string, Set<() => void>>();
  function notify(key: string) {
    listeners.get(key)?.forEach((listener) => listener());
  }
  return {
    snapshot: () => entries,
    get: (key: string) => entries.get(key),
    set<T>(key: string, initial: T, next: SetStateAction<T>) {
      entries = writeDraft(entries, key, initial, next);
      persist(entries);
      notify(key);
    },
    reset(key: string, submitted: DraftEntry | undefined) {
      const next = resetDraft(entries, key, submitted);
      if (next === entries) return;
      entries = next;
      persist(entries);
      notify(key);
    },
    clear(prefix: string, submitted: DraftsState) {
      const previous = entries;
      entries = clearDrafts(entries, prefix, submitted);
      if (entries === previous) return;
      persist(entries);
      for (const key of listeners.keys()) {
        if (previous.has(key) && !entries.has(key)) notify(key);
      }
    },
    subscribe(key: string, notify: () => void) {
      const callbacks = listeners.get(key) ?? new Set<() => void>();
      listeners.set(key, callbacks);
      callbacks.add(notify);
      return () => {
        callbacks.delete(notify);
        if (callbacks.size === 0) listeners.delete(key);
      };
    },
  };
}

function isEntry(value: unknown): value is DraftEntry {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    ('value' in value ||
      // JSON omits an explicitly undefined value, leaving only the optional revision.
      Object.keys(value).length === 0 ||
      (Object.keys(value).length === 1 &&
        'revision' in value &&
        typeof value.revision === 'string'))
  );
}

function browserDrafts(prefix: string) {
  const entries = new Map<string, DraftEntry>();
  const versions = new Map<string, string>();
  const keys = () => {
    const matches: string[] = [];
    for (let index = 0; index < globalThis.localStorage.length; index++) {
      const key = globalThis.localStorage.key(index);
      if (key?.startsWith(prefix)) matches.push(key);
    }
    return matches;
  };
  try {
    for (const key of keys()) {
      const field = key.slice(prefix.length);
      try {
        const record = globalThis.localStorage.getItem(key);
        if (!record) continue;
        const entry: unknown = JSON.parse(record);
        if (isEntry(entry)) {
          entries.set(field, { value: entry.value });
          versions.set(field, record);
        }
      } catch {
        // Ignore a damaged field and restore the rest of the form.
      }
    }
  } catch {
    // Storage can be disabled in private browsing.
  }

  const persisted = new Map(entries);
  const failedWrites = new WeakMap<DraftEntry, 'retry' | 'stale'>();
  let closed = false;
  const store = draftStore(entries, (state) => {
    if (closed) return;
    // A full store must still allow saved fields to be removed.
    for (const field of persisted.keys()) {
      if (state.has(field)) continue;
      // Retry once before the editor closes, rechecking ownership on each attempt.
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          if (versions.get(field) === globalThis.localStorage.getItem(prefix + field)) {
            globalThis.localStorage.removeItem(prefix + field);
          }
          versions.delete(field);
          persisted.delete(field);
          break;
        } catch {
          // Keep the field pending if storage stays unavailable.
        }
      }
    }
    for (const [field, entry] of state) {
      const failure = failedWrites.get(entry);
      if (persisted.get(field) === entry || failure === 'stale') continue;
      try {
        // An unrelated edit may retry a failed write long after another tab saved the form.
        if (
          failure === 'retry' &&
          (versions.get(field) ?? null) !== globalThis.localStorage.getItem(prefix + field)
        ) {
          // A later save in that tab can make the field absent again.
          failedWrites.set(entry, 'stale');
          continue;
        }
        // A fresh revision distinguishes an identical edit made in another open tab.
        const record = JSON.stringify({ ...entry, revision: Math.random().toString(36) });
        globalThis.localStorage.setItem(prefix + field, record);
        versions.set(field, record);
        persisted.set(field, entry);
      } catch {
        // Keep this edit in memory without blocking other fields.
        failedWrites.set(entry, 'retry');
      }
    }
  });
  return {
    ...store,
    async discard() {
      closed = true;
      try {
        for (const key of keys()) {
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              globalThis.localStorage.removeItem(key);
              break;
            } catch {
              // Retry once, then continue clearing the other fields.
            }
          }
        }
      } catch {
        /* Storage is unavailable. */
      }
    },
  };
}

/** Restore only after authentication, before the salon's editors receive their defaults. */
export async function restoreSalonDrafts(
  userId: string | undefined,
  orgId: string,
  locationId: string,
) {
  // A partial profile can open a salon, but cannot identify its user's saved drafts.
  if (!userId) {
    const store = createDraftStore();
    return { ...store, discard: async () => store.clear('', store.snapshot()) };
  }
  // IDs are length-prefixed so even IDs containing separators cannot share a namespace.
  const key =
    'beauty.business.drafts.v1.' +
    [userId, orgId, locationId].map((id) => `${id.length}-${id}`).join('.');
  if (Platform.OS === 'web') return browserDrafts(key + '.');

  const secure = await import('expo-secure-store');
  let entries: DraftsState = new Map();
  try {
    const saved = await secure.getItemAsync(key);
    const fields: unknown = saved && JSON.parse(saved);
    if (fields && typeof fields === 'object' && !Array.isArray(fields)) {
      entries = new Map(Object.entries(fields).filter(([, entry]) => isEntry(entry)));
    }
  } catch {
    // A damaged record or unavailable device storage still allows editing in memory.
  }

  let closed = false;
  let latest = entries;
  let writing = Promise.resolve();
  function persist(state: DraftsState) {
    latest = state;
    // Finish the in-flight write first. Skip snapshots superseded while it was pending.
    const write = () => {
      if (latest !== state) return;
      return state.size
        ? secure.setItemAsync(key, JSON.stringify(Object.fromEntries(state)))
        : secure.deleteItemAsync(key);
    };
    // Retry a transient device error once, only while this snapshot is still current.
    writing = writing
      .then(write)
      .catch(write)
      .catch(() => {});
  }

  const store = draftStore(entries, (state) => {
    if (!closed) persist(state);
  });
  return {
    ...store,
    async discard() {
      closed = true;
      persist(new Map());
      await writing;
    },
  };
}

const Drafts = createContext<ReturnType<typeof createDraftStore> | null>(null);

/** Screens in the same salon share one draft store. */
export function FormDrafts({
  store,
  children,
}: {
  store: ReturnType<typeof createDraftStore>;
  children: ReactNode;
}) {
  return <Drafts.Provider value={store}>{children}</Drafts.Provider>;
}

/** reset() ends this version of the draft. Edits made while a save was pending survive. */
export function useFormDraft<T>(
  key: string,
  initial: T,
): [T, Dispatch<SetStateAction<T>>, () => void] {
  const shared = useContext(Drafts);
  const [local] = useState(() => shared ?? createDraftStore());
  const store = shared ?? local;
  const snapshot = useCallback(() => store.get(key), [store, key]);
  const subscribe = useCallback((notify: () => void) => store.subscribe(key, notify), [store, key]);
  const entry = useSyncExternalStore(subscribe, snapshot, snapshot);
  const set = useCallback(
    (next: SetStateAction<T>) => {
      store.set(key, initial, next);
    },
    [store, key, initial],
  );
  const reset = useCallback(() => {
    store.reset(key, entry);
  }, [store, key, entry]);
  return [readDraft(entry, initial), set, reset];
}

/** End an editor session so the next visit starts with fresh defaults. */
export function useClearFormDraft(prefix: string) {
  const store = useContext(Drafts);
  // An async submit keeps the snapshot of the fields that were actually submitted.
  const submitted = store?.snapshot();
  return useCallback(() => {
    if (submitted) store?.clear(prefix, submitted);
  }, [store, prefix, submitted]);
}
