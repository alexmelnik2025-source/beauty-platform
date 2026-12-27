import { useCallback, useEffect, useRef, useState } from 'react';
import type { BusinessApi, CounterProduct } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { screenRead } from '../network';
import { withNetworkTimeout } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';

/** The products of the salon on the screen, read when it opens and after every sale. */
export function useCounterProducts(
  api: BusinessApi,
  t: Dictionary,
  { orgId, locationId }: SalonChoice,
  active = true,
) {
  const [products, setProducts] = useState<CounterProduct[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const load = useCallback(
    async function read(invalidate = false): Promise<CounterProduct[] | null> {
      pending.current?.abort();
      const controller = screenRead(() => void read());
      const { signal } = controller;
      pending.current = controller;
      if (invalidate) setProducts(null);
      setError(null);
      try {
        const list = await withNetworkTimeout(
          api.counterProducts(orgId, locationId, signal),
          signal,
        );
        if (signal.aborted) return null;
        setProducts(list);
        return list;
      } catch (cause) {
        if (!signal.aborted) setError(errorText(cause, t));
        return null;
      }
    },
    [api, orgId, locationId, t],
  );
  useEffect(() => {
    if (!active) return;
    void load();
    return () => pending.current?.abort();
  }, [active, load]);
  return { products, error, load };
}
