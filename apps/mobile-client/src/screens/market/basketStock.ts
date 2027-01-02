import { ApiError, type ClientApi } from '../../api';
import { sellerOrder, type Basket } from '../../shop';
import { withNetworkTimeout } from '../../withNetworkTimeout';
import { offerRows, type Channel, type StockItem } from './catalog';
import { marketCard, salonRow } from './marketStock';

/** A row kept in the basket; `basketPrice` is the price it had there before the salon's change. */
export type BasketRow = StockItem & { basketPrice?: number; addedAsGuest?: boolean };

/** Current rows by `stockKey`; `null` means the salon no longer offers the product. */
export type FreshStock = ReadonlyMap<string, StockItem | null>;

// The two channels share product ids but not checkout references.
const stockKey = (row: StockItem) => (row.channel ?? 'salon') + ':' + row.id;

export const freshStock = (rows: StockItem[]): FreshStock =>
  new Map(rows.map((row) => [stockKey(row), row]));

export function isSoldOut(row: StockItem) {
  return !row.offers[0]?.available;
}

/**
 * Put current names, prices, photos and availability on the kept rows. The seller, channel and
 * country a row was added with never change, and quantities live in the basket itself.
 */
export function updateBasketRows(rows: BasketRow[], fresh: FreshStock, basket: Basket) {
  let changed = false;
  const next = rows.map((row) => {
    const latest = fresh.get(stockKey(row));
    if (latest === undefined) return row;
    changed = true;
    if (!latest)
      return { ...row, offers: row.offers.map((offer) => ({ ...offer, available: false })) };
    const before = row.offers[0]!;
    const now = latest.offers[0]!;
    const known = basket.has(row.id) && before.currency === now.currency;
    return {
      ...row,
      ...latest,
      country: row.country,
      channel: row.channel,
      basketPrice: known ? (row.basketPrice ?? before.priceGrosze) : undefined,
    };
  });
  return changed ? next : rows;
}

/** The previous price to tell the client about, if it differs from the current one. */
export function previousPrice(row: BasketRow) {
  return row.basketPrice === row.offers[0]?.priceGrosze ? undefined : row.basketPrice;
}

/** Everything the client agrees to when ordering these rows. */
export function orderTerms(rows: StockItem[], basket: Basket, delivery: boolean) {
  const order = sellerOrder(rows, basket);
  return JSON.stringify([
    order.offer.currency,
    order.checkoutItems,
    rows.map((row) => row.offers[0]?.checkoutSeller),
    order.subtotal,
    delivery && [order.courier, order.fee],
  ]);
}

/**
 * Read each salon list or Market card behind the chosen rows once. A failed read leaves its rows
 * untouched, so one unreachable salon does not hide the current prices of the others.
 */
export async function readBasketStock(
  api: ClientApi,
  chosen: StockItem[],
  rows: StockItem[],
  signal: AbortSignal,
  countries: Record<Channel, string | undefined>,
) {
  const reads = new Map<string, Promise<StockItem[]>>();
  const sources = new Map<string, StockItem>();
  const source = (row: StockItem) =>
    row.channel === 'market'
      ? 'market:' + (row.catalogProductId ?? row.id)
      : 'salon:' + row.offers[0]!.salon.slug;
  for (const row of chosen) sources.set(source(row), row);
  for (const [key, row] of sources)
    reads.set(
      key,
      row.channel === 'market'
        ? marketCard(api, row.catalogProductId ?? row.id, signal, countries.market).then((card) =>
            offerRows(card, countries.market),
          )
        : api.salonProducts(row.offers[0]!.salon.slug, signal, countries.salon).then((shop) => {
            const { salon } = row.offers[0]!;
            return shop.products.map((item) => salonRow(salon, shop, item, countries.salon));
          }),
    );
  const fresh = new Map<string, StockItem | null>();
  let failure: unknown;
  await Promise.all(
    Array.from(reads, async ([key, read]) => {
      let latest: FreshStock = new Map();
      try {
        latest = freshStock(await withNetworkTimeout(read));
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) {
          failure ??= error;
          return;
        }
      }
      for (const row of rows)
        if (source(row) === key) fresh.set(stockKey(row), latest.get(stockKey(row)) ?? null);
    }),
  );
  return { fresh: fresh as FreshStock, failure };
}
