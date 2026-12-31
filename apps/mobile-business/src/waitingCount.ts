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
      if (
        !Array.isArray(list?.items) ||
        list.items.some((item) => typeof item?.id !== 'string' || !item.id.trim())
      ) {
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
  const [badge, setBadge] = useState<{ salon: SalonChoice; count: number } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const known = cache.peek(salon);
    setBadge(known ? { salon, count: known.items.length } : null);
    if (known) return;
    const controller = screenRead(() => setAttempt((n) => n + 1));
    const { signal } = controller;
    readMyWaitlist(api, salon, signal).then(
      () => {
        if (signal.aborted) return;
        // A screen refresh may have superseded the menu request.
        const latest = cache.peek(salon);
        if (latest) setBadge({ salon, count: latest.items.length });
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [api, salon, enabled, attempt]);
  return enabled && badge?.salon === salon ? badge.count : 0;
}
