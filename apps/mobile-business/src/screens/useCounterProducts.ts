import { useCallback, useEffect, useRef, useState } from 'react';
import type { BusinessApi, CounterGoods, CounterProduct } from '../api';
import { errorText } from '../errors';
import type { Dictionary } from '../i18n';
import { screenRead } from '../network';
import { withNetworkTimeout } from './HistoryScreen';
import type { SalonChoice } from './SalonsScreen';

function validProduct(product: CounterProduct): boolean {
  return (
    typeof product?.id === 'string' &&
    product.id.trim() !== '' &&
    typeof product.name === 'string' &&
    product.name.trim() !== '' &&
    Number.isSafeInteger(product.priceGrosze) &&
    product.priceGrosze >= 0 &&
    (product.available === null ||
      (Number.isSafeInteger(product.available) && product.available >= 0))
  );
}

/** The products of the salon on the screen, read when it opens and after every sale. */
export function useCounterProducts(
  api: BusinessApi,
  t: Dictionary,
  { orgId, locationId }: SalonChoice,
  active = true,
) {
  const [products, setProducts] = useState<CounterGoods | null>(null);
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
        // A partial list would silently drop cart lines during reconciliation.
        // The picker keeps the first row per id, while the cart would use the last price.
        if (
          !Array.isArray(list) ||
          !list.every(validProduct) ||
          new Set(list.map((product) => product.id)).size !== list.length
        ) {
          setError(t.error.generic);
          return null;
        }
        setProducts(list);
        return list;
      } catch (cause) {
        if (!signal.aborted) setError(errorText(cause, t));
        return null;
      }
    },
    [api, orgId, locationId, t],
  );
  const location = useRef({ orgId, locationId });
  useEffect(() => {
    if (location.current.orgId !== orgId || location.current.locationId !== locationId) {
      location.current = { orgId, locationId };
      setProducts(null);
      setError(null);
    }
    if (!active) return;
    void load();
    return () => pending.current?.abort();
  }, [active, load, orgId, locationId]);
  return { products, error, load };
}
