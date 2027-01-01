import { useEffect, useEffectEvent, useState } from 'react';
import type { ClientApi, ShopCategory, ShopProduct } from '../../api';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { offerRows, type StockItem } from './catalog';
import { savedStock } from './marketStock';

type Snapshot = {
  key: string;
  rows: StockItem[];
  page: number;
  more: boolean;
  busy: boolean;
  failure?: unknown;
};

const empty: Snapshot = { key: '', rows: [], page: 1, more: false, busy: true };

export function useMarketStock(
  api: ClientApi,
  country: string | undefined,
  enabled: boolean,
  query: string,
  category: ShopCategory | null,
  saved: string[] | undefined,
  /** Rows just read from the server, never the ones kept from an earlier page. */
  onRead?: (rows: StockItem[]) => void,
) {
  const q = query.trim();
  const filter = category ?? undefined;
  const hearts = q ? undefined : saved;
  const key = JSON.stringify([api.sessionId, country, enabled, q, filter, !!hearts]);
  const [snapshot, setSnapshot] = useState(empty);
  const [request, setRequest] = useState({ key, page: 1 });
  if (request.key !== key) setRequest({ key, page: 1 });
  const current = snapshot.key === key ? snapshot : empty;
  // A detail read can retire a listed card or change the sellers and variants on it.
  function refreshCard(id: string, card?: ShopProduct) {
    setSnapshot((old) => {
      if (old.key !== key) return old;
      const index = old.rows.findIndex((row) => row.catalogProductId === id);
      if (index < 0) return old;
      const rows = old.rows.filter((row) => row.catalogProductId !== id);
      if (card) rows.splice(index, 0, ...offerRows(card, country));
      return { ...old, rows };
    });
  }
  const previous = useEffectEvent(() => current.rows);
  const announce = useEffectEvent((rows: StockItem[]) => onRead?.(rows));
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const before = previous();
    const { page } = request;
    const publish = (rows: StockItem[], more = false, busy = false, failure?: unknown) => {
      if (!signal.aborted) setSnapshot({ key, rows, page, more, busy, failure });
    };
    const received = (rows: StockItem[]) => {
      if (!signal.aborted) announce(rows);
      return rows;
    };
    async function read() {
      if (hearts) {
        publish(received(await savedStock(api, hearts, signal, country)));
      } else {
        const result = await api.shop({ q, category: filter, page }, { country, signal });
        const ids = new Set(result.products.map((card) => card.id));
        const retained = page > 1 ? before.filter((row) => !ids.has(row.catalogProductId!)) : [];
        const rows = received(result.products.flatMap((card) => offerRows(card, country)));
        publish(
          [...retained, ...rows],
          result.products.length > 0 && page * result.pageSize < result.total,
        );
      }
    }
    publish(before, false, true);
    const start = () => {
      void withNetworkTimeout(read()).catch((error) => {
        if (signal.aborted) return;
        setSnapshot((value) => ({ ...value, busy: false, failure: error }));
        controller.abort();
      });
    };
    const timer = setTimeout(start, q && page === 1 ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [api, key, request, enabled, country, q, filter, hearts]);
  return {
    ...current,
    refreshCard,
    retry: () => setRequest({ key, page: current.page }),
    loadMore: current.more ? () => setRequest({ key, page: current.page + 1 }) : undefined,
  };
}
