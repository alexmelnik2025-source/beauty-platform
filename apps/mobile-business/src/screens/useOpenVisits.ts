import { useCallback, useEffect, useRef, useState } from 'react';
import type { BusinessApi, OpenVisits } from '../api';
import { screenRead } from '../network';
import { SalonReadCache, withNetworkTimeout } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';

const PAGE = 100;
/** The server's own ceiling; the rest comes up as the first ones are closed. */
const MOST = 1000;
const cache = new SalonReadCache<OpenVisits>();

/** Visits not closed as they are now: read when the screen opens and after every visit card. */
export function useOpenVisits(api: BusinessApi, salon: SalonChoice) {
  const [list, setList] = useState<OpenVisits | null>(() => cache.peek(salon) ?? null);
  const [failure, setFailure] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const limit = useRef(PAGE);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    // Only the newest answer counts: an older one may still have a visit closed since.
    request.current?.abort();
    const controller = screenRead(() => void load());
    request.current = controller;
    const { signal } = controller;
    setFailure(null);
    setLoading(true);
    try {
      const next = await withNetworkTimeout(
        api.openVisits(salon.locationId, limit.current, signal),
        signal,
      );
      if (signal.aborted) return;
      cache.set(salon, next);
      setList(next);
    } catch (cause) {
      if (!signal.aborted) setFailure(cause);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [api, salon]);

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  const more =
    list && list.visits.length < Math.min(list.total, MOST)
      ? () => {
          limit.current = Math.min(list.visits.length + PAGE, MOST);
          return load();
        }
      : undefined;
  return { list, failure, loading, load, more };
}

export type OpenVisitsState = ReturnType<typeof useOpenVisits>;
