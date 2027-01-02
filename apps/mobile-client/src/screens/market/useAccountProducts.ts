import { useEffect, useEffectEvent, useState } from 'react';
import { ApiError, type ClientApi } from '../../api';
import { claimProducts, finishImport, IMPORT_BATCH } from '../../savedProductStorage';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { newMergeId } from './sharedBasket';

export type AccountProducts = {
  ids: string[];
  loading: boolean;
  failure?: unknown;
  toggle: (id: string) => void;
  retry: () => void;
};

const empty: AccountProducts = { ids: [], loading: true, toggle: () => {}, retry: () => {} };

// Run even if Market has never been opened. A guest list belongs to the first
// signed-in client, not to the next person who happens to open the tab.
export function useAccountProducts(
  api: ClientApi,
  personId: string | undefined,
  onEnded: () => void,
): AccountProducts | undefined {
  const session = api.sessionId;
  const ended = useEffectEvent(onEnded);
  const [view, setView] = useState<AccountProducts & { personId: string; session: number }>();
  useEffect(() => {
    if (!personId) {
      setView(undefined);
      return;
    }
    const owner = personId;
    let live = true;
    const current = () => live && api.sessionId === session && api.signedIn;
    let confirmed = new Set<string>();
    let loaded = false;
    let running = false;
    // Store the desired state, not a toggle request. Two taps during a slow
    // write must leave the server and the displayed heart in the same state.
    const changes = new Map<string, boolean>();
    const selected = (id: string) => changes.get(id) ?? confirmed.has(id);
    function publish(failure?: unknown) {
      if (!current()) return;
      const ids = [...new Set([...confirmed, ...changes.keys()])].filter(selected);
      setView({
        personId: owner,
        session,
        ids,
        loading: !loaded && !failure,
        failure,
        toggle,
        retry,
      });
    }
    function toggle(id: string) {
      if (!current()) return;
      changes.set(id, !selected(id));
      publish();
      void sync();
    }
    function retry() {
      if (running || !current()) return;
      publish();
      void sync();
    }
    async function sync() {
      if (running || !current()) return;
      running = true;
      try {
        if (!loaded) {
          let claim = await claimProducts(owner, newMergeId);
          while (claim && current()) {
            await withNetworkTimeout(
              api.importProducts(claim.importId, claim.ids.slice(0, IMPORT_BATCH)),
            );
            if (!current()) return;
            claim = await finishImport(claim, newMergeId);
          }
          if (!current()) return;
          const result = await withNetworkTimeout(api.savedProducts());
          if (!Array.isArray(result?.ids)) throw new TypeError('Incomplete favorites response');
          confirmed = new Set(result.ids);
          loaded = true;
          publish();
        }
        while (changes.size && current()) {
          const [id, saved] = changes.entries().next().value!;
          try {
            await withNetworkTimeout(api.saveProduct(id, saved));
          } catch (error) {
            if (error instanceof ApiError && error.status === 404) changes.delete(id);
            throw error;
          }
          if (saved) confirmed.add(id);
          else confirmed.delete(id);
          if (changes.get(id) === saved) changes.delete(id);
          publish();
        }
      } catch (error) {
        if (!live) return;
        if (!api.signedIn) ended();
        else publish(error);
      } finally {
        running = false;
      }
    }
    retry();
    return () => {
      live = false;
    };
  }, [api, personId, session]);
  if (!personId) return undefined;
  return view?.personId === personId && view.session === session ? view : empty;
}
