import { useContext, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ClientApi } from '../../api';
import { ClientMarketContext } from '../../clientMarket';
import type { Basket } from '../../shop';
import {
  isSoldOut,
  orderTerms,
  readBasketStock,
  updateBasketRows,
  type BasketRow,
  type FreshStock,
} from './basketStock';

/**
 * Whether the buyer's country is known well enough to judge rows of `country`. Rows read without
 * a country keep working when the profile is unavailable, as in the catalogue.
 */
export function useBasketCountry() {
  const market = useContext(ClientMarketContext);
  const profile = market?.profile;
  const country =
    market?.selected?.country ??
    (profile?.countries.length === 1 ? profile.countries[0]?.country : undefined);
  const unknown =
    !market || profile
      ? profile && !profile.selection && profile.countries.length > 1 && !country
        ? ('choose' as const)
        : undefined
      : market.error
        ? ('failed' as const)
        : ('loading' as const);
  return {
    country,
    salonCountry: market?.selected?.country,
    reload: market?.reload,
    /** Why these rows cannot be compared with the buyer's country yet. */
    hold: (rowCountry: string | undefined) =>
      unknown === 'loading' || rowCountry !== undefined ? unknown : undefined,
    foreign: (rowCountry: string | undefined) => rowCountry !== undefined && rowCountry !== country,
  };
}

/** Reads the basket's current stock when it opens and again right before an order. */
export function useBasketStock(
  api: ClientApi,
  items: BasketRow[],
  basket: Basket,
  onFresh: ((fresh: FreshStock) => void) | undefined,
) {
  const buyer = useBasketCountry();
  const [failure, setFailure] = useState<unknown>();
  const [attempt, retry] = useState(0);
  const alive = useRef<AbortController | null>(null);
  const comparable = (row: BasketRow) => !buyer.hold(row.country) && !buyer.foreign(row.country);
  const read = (rows: BasketRow[], signal: AbortSignal) =>
    readBasketStock(api, rows, items.filter(comparable), signal, {
      market: buyer.country,
      salon: buyer.salonCountry,
    });
  const refresh = useEffectEvent(async (signal: AbortSignal) => {
    setFailure(undefined);
    const chosen = items.filter((row) => basket.has(row.id) && comparable(row));
    const result = await read(chosen, signal);
    if (signal.aborted) return;
    onFresh?.(result.fresh);
    setFailure(result.failure);
  });
  // A country that has just become known makes more rows comparable.
  const ready = items.some((row) => basket.has(row.id) && comparable(row));
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [api, ready, buyer.country, buyer.salonCountry, attempt]);
  useEffect(() => {
    const controller = new AbortController();
    alive.current = controller;
    return () => controller.abort();
  }, []);

  /**
   * Resolves to true only while the order still matches what the client sees. `repeated` is for
   * resending an order that may already exist: it can itself have taken the last piece.
   */
  async function confirm(rows: BasketRow[], delivery: boolean, repeated = false) {
    const signal = alive.current?.signal;
    if (!signal || signal.aborted) return false;
    const { fresh, failure } = await read(rows, signal);
    if (signal.aborted) return false;
    if (failure) throw failure;
    const usable = repeated
      ? new Map(
          Array.from(fresh).flatMap(([key, row]) =>
            row && !isSoldOut(row) ? [[key, row] as const] : [],
          ),
        )
      : fresh;
    onFresh?.(usable);
    setFailure(undefined);
    const latest = updateBasketRows(rows, usable, basket);
    return (
      !latest.some(isSoldOut) &&
      orderTerms(latest, basket, delivery) === orderTerms(rows, basket, delivery)
    );
  }
  return { buyer, failure, retry: () => retry((n) => n + 1), confirm };
}
