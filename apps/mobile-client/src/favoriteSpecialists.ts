import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ClientApi } from './api';
import { ApiError } from './api';
import { withNetworkTimeout } from './withNetworkTimeout';

/**
 * Which specialists have the heart. One list for the whole app: a heart given in the search is
 * already filled on the salon's page and in "Ulubione".
 */
type Hearts = { ids: ReadonlySet<string> | null; listeners: Set<() => void> };
const hearts = new WeakMap<ClientApi, Hearts>();

function heartsOf(api: ClientApi) {
  let known = hearts.get(api);
  if (!known) hearts.set(api, (known = { ids: null, listeners: new Set() }));
  return known;
}

function publish(api: ClientApi, ids: ReadonlySet<string> | null) {
  const known = heartsOf(api);
  known.ids = ids;
  known.listeners.forEach((notify) => notify());
}

/** Another person signed in, or nobody is signed in any more. */
export const forgetFavoriteSpecialists = (api: ClientApi) => publish(api, null);

export async function readFavoriteSpecialists(api: ClientApi) {
  const list = await withNetworkTimeout(api.favoriteSpecialists());
  if (!Array.isArray(list?.items) || list.items.some((item) => !item?.staffId || !item.salon?.slug))
    throw new TypeError('Incomplete list of favourite specialists');
  publish(api, new Set(list.items.map((item) => item.staffId)));
  return list.items;
}

/** Sets the heart as asked. A specialist already taken off the list is not a failure. */
export async function changeFavoriteSpecialist(api: ClientApi, staffId: string, add: boolean) {
  try {
    await withNetworkTimeout(
      add ? api.addFavoriteSpecialist(staffId) : api.removeFavoriteSpecialist(staffId),
    );
  } catch (error) {
    if (add || !(error instanceof ApiError && error.status === 404) || !api.signedIn) throw error;
  }
  const { ids } = heartsOf(api);
  const next = new Set(ids);
  if (add) next.add(staffId);
  else next.delete(staffId);
  publish(api, next);
}

/** `saved` is null until it is known: no heart is drawn then, so none can lie. */
export function useFavoriteSpecialists(
  api: ClientApi,
  signedIn: boolean,
  onFailure: (error: unknown) => void,
) {
  const subscribe = useCallback(
    (notify: () => void) => {
      const { listeners } = heartsOf(api);
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    [api],
  );
  const read = () => heartsOf(api).ids;
  const saved = useSyncExternalStore(subscribe, read, read);
  const [changing, setChanging] = useState<string | null>(null);
  const pending = useRef(false);
  const failure = useRef(onFailure);
  failure.current = onFailure;
  const unknown = signedIn && saved === null;
  useEffect(() => {
    // Without an answer the hearts simply stay away: the screen itself works.
    if (unknown) void readFavoriteSpecialists(api).catch(() => undefined);
  }, [api, unknown]);
  const toggle = useCallback(
    async (staffId: string) => {
      if (pending.current) return;
      pending.current = true;
      setChanging(staffId);
      try {
        await changeFavoriteSpecialist(api, staffId, !heartsOf(api).ids?.has(staffId));
      } catch (error) {
        failure.current(error);
      } finally {
        pending.current = false;
        setChanging(null);
      }
    },
    [api],
  );
  return { saved: signedIn ? saved : null, changing, toggle };
}
