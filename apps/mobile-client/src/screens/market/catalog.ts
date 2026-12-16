import type { Locale, ShopCategory, ShopOffer, ShopProduct } from '../../api';
import { filterMarketProducts, type MarketSelection } from '../../shop';

// Keep the salon product id on each raw row. CartPickup and visit reservations use that id.
export type StockItem = ShopProduct & { catalogProductId?: string | null };
export type Filters = MarketSelection & {
  available?: boolean;
  min?: number;
  max?: number;
};

export function cardId(item: StockItem) {
  return item.catalogProductId ? 'catalog-' + item.catalogProductId : item.id;
}

export function groupProducts(rows: StockItem[]) {
  const groups = new Map<string, ShopProduct>();
  for (const row of rows) {
    const id = cardId(row);
    let card = groups.get(id);
    if (!card) {
      card = { ...row, id, offers: [] };
      groups.set(id, card);
    }
    card.offers.push(...row.offers);
  }
  for (const card of groups.values()) {
    card.offers.sort(byPrice);
    card.fromPriceGrosze = card.offers[0]?.priceGrosze ?? 0;
  }
  return Array.from(groups.values());
}

function byPrice(a: ShopOffer, b: ShopOffer) {
  return (
    Number(b.available) - Number(a.available) ||
    a.currency.localeCompare(b.currency) ||
    a.priceGrosze - b.priceGrosze
  );
}

export function priceRange(rows: StockItem[]) {
  const offers = rows.flatMap((row) => row.offers);
  const currency = offers[0]?.currency;
  if (!currency || offers.some((o) => o.currency !== currency)) return;
  const prices = offers.map((o) => o.priceGrosze);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  if (min < max) return { min, max, currency };
}

// Filter before grouping so a price, availability and salon always refer to the same offer.
export function catalogResults(
  rows: StockItem[],
  filters: Filters,
  category: ShopCategory | null,
  query: string,
  locale: Locale,
) {
  const matches = filterMarketProducts(
    rows,
    { ...filters, price: '' },
    category,
    query.trim().toLocaleLowerCase(locale),
    locale,
  );
  const cards = groupProducts(
    matches.filter((item) =>
      item.offers.some(
        (o) =>
          (!filters.available || o.available) &&
          (filters.min == null || o.priceGrosze >= filters.min) &&
          (filters.max == null || o.priceGrosze <= filters.max),
      ),
    ),
  );
  // The sort key is the cheapest matching available offer, never an out-of-stock price.
  return filters.price
    ? filterMarketProducts(cards, { brand: '', salon: '', price: filters.price }, null, '', locale)
    : cards;
}

// Follow the displayed order, including after a distance sort.
export function adjacentOffer(offers: ShopOffer[], id: string, direction: 1 | -1) {
  const available = offers.filter((offer) => offer.available);
  const index = available.findIndex((offer) => offer.productId === id);
  if (index < 0) return;
  return available[(index + direction + available.length) % available.length];
}
