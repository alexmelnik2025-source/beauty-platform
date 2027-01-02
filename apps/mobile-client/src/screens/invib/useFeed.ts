import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientApi, InvibFeedQuery, InvibPicture } from '../../api';
import { withNetworkTimeout } from '../../withNetworkTimeout';

/** The photos of InVib, page after page; another search starts from the beginning. */
export function useFeed(api: ClientApi, query: InvibFeedQuery) {
  const key = JSON.stringify(query);
  const [state, setState] = useState<{
    key: string;
    items: InvibPicture[];
    next: string | null;
    error?: unknown;
  } | null>(null);
  const [busy, setBusy] = useState(true);
  const active = useRef<AbortController | null>(null);

  const load = useCallback(
    async (before: InvibPicture[], cursor?: string) => {
      active.current?.abort();
      const controller = new AbortController();
      active.current = controller;
      setBusy(true);
      try {
        const page = await withNetworkTimeout(
          api.invibFeed({ ...(JSON.parse(key) as InvibFeedQuery), cursor }, controller.signal),
        );
        if (controller.signal.aborted) return;
        // A work never appears twice, also when it moved between two reads.
        const known = new Set(before.map(({ id }) => id));
        const fresh = page.items.filter(({ id }) => !known.has(id));
        setState({ key, items: [...before, ...fresh], next: page.next });
      } catch (error) {
        if (controller.signal.aborted) return;
        controller.abort();
        setState({ key, items: before, next: cursor ?? null, error });
      }
      setBusy(false);
    },
    [api, key],
  );
  useEffect(() => {
    void load([]);
    return () => active.current?.abort();
  }, [load]);

  const shown = state?.key === key ? state : null;
  return {
    items: shown?.items ?? [],
    error: busy ? undefined : shown?.error,
    busy: busy || !shown,
    more: shown !== null && shown.next !== null,
    loadMore: () => {
      if (!busy && shown?.next && !shown.error) void load(shown.items, shown.next);
    },
    retry: () => void load(shown?.items ?? [], shown?.next ?? undefined),
  };
}
