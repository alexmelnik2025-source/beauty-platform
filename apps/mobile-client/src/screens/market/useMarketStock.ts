import { useEffect, useEffectEvent, useState } from 'react';
import type { ClientApi, ShopCategory, ShopList, ShopProduct } from '../../api';
import { emptyMarketSelection } from '../../shop';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { offerRows, serverFilters, type Filters, type priceRange, type StockItem } from './catalog';
import { savedStock } from './marketStock';

/** What can be chosen in the whole catalogue, not only on the pages already read. */
export type MarketChoices = {
  brands: string[];
  salons: Map<string, string>;
  categories: ShopCategory[];
  range: ReturnType<typeof priceRange>;
};

function readChoices({ facets, products }: ShopList): MarketChoices | null {
  if (!facets) return null;
  const { minPriceGrosze: min, maxPriceGrosze: max } = facets;
  const currency = products[0]?.offers[0]?.currency;
  return {
    brands: facets.brands.map((row) => row.brand),
    salons: new Map(facets.salons.map((row) => [row.slug, row.name])),
    categories: facets.categories.map((row) => row.category),
    range: currency && min != null && max != null && min < max ? { min, max, currency } : undefined,
  };
}

type Snapshot = {
  key: string;
  rows: StockItem[];
  page: number;
  /** The mark this page was asked with, and the one of the page after it. */
  cursor?: string;
  next?: string;
  /** Every match, when the server has filtered the whole catalogue. */
  total?: number;
  more: boolean;
  busy: boolean;
  failure?: unknown;
};

type Request = Pick<Snapshot, 'key' | 'page' | 'cursor'>;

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
  filters: Filters = emptyMarketSelection,
) {
  const q = query.trim();
  const filter = category ?? undefined;
  const hearts = q ? undefined : saved;
  // The saved products are read one by one and filtered here.
  const wanted = JSON.stringify(hearts ? {} : serverFilters(filters));
  const key = JSON.stringify([api.sessionId, country, enabled, q, filter, !!hearts, wanted]);
  const [snapshot, setSnapshot] = useState(empty);
  const [request, setRequest] = useState<Request>({ key, page: 1 });
  if (request.key !== key) setRequest({ key, page: 1 });
  // What there is to choose from comes from a reading without the filters, so that one brand
  // does not hide the others. null = the server does not tell.
  const [choices, setChoices] = useState(new Map<string, MarketChoices | null>());
  const remember = (scope: string, list: ShopList) =>
    setChoices((old) => new Map(old).set(scope, readChoices(list)));
  const scopeOf = (text: string, chosen: ShopCategory | undefined) =>
    JSON.stringify([api.sessionId, country, text, chosen]);
  const scope = scopeOf(q, filter);
  const everything = scopeOf('', undefined);
  const current = snapshot.key === key ? snapshot : empty;
  // A detail read can retire a listed card or change the sellers and variants on it.
  function refreshCard(id: string, card?: ShopProduct) {
    setSnapshot((old) => {
      if (old.key !== key) return old;
      const index = old.rows.findIndex((row) => row.catalogProductId === id);
      if (index < 0) return old;
      const rows = old.rows.filter((row) => row.catalogProductId !== id);
      if (card) rows.splice(index, 0, ...offerRows(card, country));
      const total = old.total != null && !card ? old.total - 1 : old.total;
      return { ...old, rows, total };
    });
  }
  const previous = useEffectEvent(() => current.rows);
  const lastTotal = useEffectEvent(() => current.total);
  const announce = useEffectEvent((rows: StockItem[]) => onRead?.(rows));
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const before = previous();
    const { page } = request;
    const publish = (rows: StockItem[], next: Partial<Snapshot> = {}) => {
      if (!signal.aborted)
        setSnapshot({ key, rows, page, cursor: request.cursor, more: false, busy: false, ...next });
    };
    const received = (rows: StockItem[]) => {
      if (!signal.aborted) announce(rows);
      return rows;
    };
    async function read() {
      if (hearts) {
        publish(received(await savedStock(api, hearts, signal, country)));
      } else {
        const chosen = JSON.parse(wanted) as ReturnType<typeof serverFilters>;
        const result = await api.shop(
          // A server without marks has given none for the page, and counts its pages instead.
          page > 1 && !request.cursor
            ? { q, category: filter, page }
            : { q, category: filter, page, ...chosen, cursor: request.cursor ?? 'start' },
          { country, signal },
        );
        if (!signal.aborted && page === 1 && wanted === '{}') remember(scope, result);
        const ids = new Set(result.products.map((card) => card.id));
        const retained = page > 1 ? before.filter((row) => !ids.has(row.catalogProductId!)) : [];
        const rows = received(result.products.flatMap((card) => offerRows(card, country)));
        const marked = result.nextCursor !== undefined;
        publish([...retained, ...rows], {
          next: result.nextCursor ?? undefined,
          total: marked ? result.total : undefined,
          more: marked
            ? !!result.nextCursor
            : result.products.length > 0 && page * result.pageSize < result.total,
        });
      }
    }
    publish(before, { busy: true, total: page > 1 ? lastTotal() : undefined });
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
  }, [api, key, request, enabled, country, q, filter, hearts, wanted, scope]);
  // Only what the list itself does not bring: a search or a filter that came before its choices.
  const missing = [...new Set([everything, scope])].filter(
    (value) => !choices.has(value) && !(value === scope && wanted === '{}'),
  );
  // A server that has just answered without a total would not tell the choices either.
  const ask = enabled && !hearts && current.total != null ? missing.join('\n') : '';
  const readMissing = useEffectEvent((signal: AbortSignal) => {
    for (const value of missing) {
      const own = value === scope ? { q, category: filter } : {};
      withNetworkTimeout(api.shop({ ...own, cursor: 'start', pageSize: 1 }, { country, signal }))
        .then((result) => !signal.aborted && remember(value, result))
        // The list is there without them: the choices of the loaded products remain.
        .catch(() => undefined);
    }
  });
  useEffect(() => {
    if (!ask) return;
    const controller = new AbortController();
    readMissing(controller.signal);
    return () => controller.abort();
  }, [ask]);
  const here = hearts ? undefined : choices.get(scope);
  return {
    ...current,
    /** Without it the choices are the ones of the loaded products. */
    choices: here
      ? { ...here, categories: (choices.get(everything) ?? here).categories }
      : undefined,
    /** How many products these filters leave, before they are set. */
    countMatches:
      current.total == null
        ? undefined
        : async (draft: Filters, signal: AbortSignal) =>
            (
              await withNetworkTimeout(
                api.shop(
                  {
                    q,
                    category: filter,
                    ...serverFilters(draft),
                    cursor: 'start',
                    pageSize: 1,
                  },
                  { country, signal },
                ),
              )
            ).total,
    refreshCard,
    retry: () => setRequest({ key, page: current.page, cursor: current.cursor }),
    loadMore: current.more
      ? () => setRequest({ key, page: current.page + 1, cursor: current.next })
      : undefined,
  };
}
