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
  const list = await api.myWaitlist(salon.orgId, salon.locationId, signal);
  if (!Array.isArray(list?.items)) throw new ApiError(200, 'Missing waiting clients');
  if (!signal.aborted) cache.set(salon, list);
  return list;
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
      (value) => !signal.aborted && setBadge({ salon, count: value.items.length }),
      () => undefined,
    );
    return () => controller.abort();
  }, [api, salon, enabled, attempt]);
  return enabled && badge?.salon === salon ? badge.count : 0;
}
