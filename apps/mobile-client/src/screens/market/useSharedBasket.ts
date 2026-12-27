import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';
import type { ClientApi } from '../../api';
import { marketRequests, type SavedMerge } from '../../storage';
import { SharedBasket, type SharedBasketState } from './sharedBasket';

const none: SharedBasketState = {
  busy: true,
  ordering: false,
  merging: false,
  unsupported: false,
  skipped: [],
};
const noSnapshot = () => none;
const noSubscription = () => () => {};

/** The basket on the server while a client is signed in; undefined for a guest. */
export function useSharedBasket(
  api: ClientApi,
  personId: string | undefined,
  guest: () => SavedMerge['items'],
  onMerged: (marketOfferIds: string[]) => void,
  onEnded: () => void,
) {
  const [actions, setActions] = useState<SharedBasket>();
  const chosen = useEffectEvent(guest);
  const merged = useEffectEvent(onMerged);
  const ended = useEffectEvent(onEnded);
  const session = api.sessionId;
  useEffect(() => {
    if (!personId) return;
    const basket = new SharedBasket({
      api,
      personId,
      store: marketRequests,
      guest: chosen(),
      onMerged: (ids) => merged(ids),
      onEnded: () => {
        if (!api.signedIn) ended();
      },
    });
    setActions(basket);
    void basket.load();
    return () => {
      basket.close();
      setActions(undefined);
    };
  }, [api, personId, session]);
  const state = useSyncExternalStore(
    actions?.subscribe ?? noSubscription,
    actions?.snapshot ?? noSnapshot,
    noSnapshot,
  );
  return actions && !state.unsupported ? { ...state, actions } : undefined;
}
export type SharedBasketView = NonNullable<ReturnType<typeof useSharedBasket>>;
