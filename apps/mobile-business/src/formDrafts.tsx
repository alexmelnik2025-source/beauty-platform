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
  let entries: DraftsState = new Map();
  const listeners = new Map<string, Set<() => void>>();
  function notify(key: string) {
    listeners.get(key)?.forEach((listener) => listener());
  }
  return {
    snapshot: () => entries,
    get: (key: string) => entries.get(key),
    set<T>(key: string, initial: T, next: SetStateAction<T>) {
      entries = writeDraft(entries, key, initial, next);
      notify(key);
    },
    reset(key: string, submitted: DraftEntry | undefined) {
      const next = resetDraft(entries, key, submitted);
      if (next === entries) return;
      entries = next;
      notify(key);
    },
    clear(prefix: string, submitted: DraftsState) {
      const previous = entries;
      entries = clearDrafts(entries, prefix, submitted);
      if (entries === previous) return;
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

const Drafts = createContext<ReturnType<typeof createDraftStore> | null>(null);

/** Drafts live in memory for the current salon session, including across screen unmounts. */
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
