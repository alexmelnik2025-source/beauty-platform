import { useEffect, useState } from 'react';
import { ApiError, type BusinessApi, type MyWaitlist } from './api';
import { screenRead } from './network';
import type { SalonChoice } from './screens/SalonsScreen';
import { SalonReadCache } from './screens/HistoryScreen';

const cache = new SalonReadCache<MyWaitlist>();

/** The screen reads the list itself; the badge in the menu follows it without another request. */
export async function readMyWaitlist(
  api: BusinessApi,
  salon: SalonChoice,
  signal: AbortSignal,
): Promise<MyWaitlist> {
  // The screen always refreshes. Detach the previous read so a late reply cannot
  // replace the new badge, even if the latest request fails.
  cache.clear(salon);
  return cache.read(
    salon,
    async () => {
      const list = await api.myWaitlist(salon.orgId, salon.locationId, signal);
      if (!Array.isArray(list?.items) || list.items.some((item) => !item?.id)) {
        throw new ApiError(200, 'Missing waiting clients');
      }
      return list;
    },
    undefined,
    signal,
  );
}

/** How many clients wait; 0 until it is known. The menu works without it. */
export function useWaitingCount(api: BusinessApi, salon: SalonChoice, enabled: boolean): number {
  const [list, setList] = useState<MyWaitlist | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const known = cache.peek(salon);
    setList(known ?? null);
    if (known) return;
    const controller = screenRead(() => setAttempt((n) => n + 1));
    const { signal } = controller;
    readMyWaitlist(api, salon, signal).then(
      (value) => !signal.aborted && setList(value),
      () => undefined,
    );
    return () => controller.abort();
  }, [api, salon, enabled, attempt]);
  return enabled ? (list?.items.length ?? 0) : 0;
}
