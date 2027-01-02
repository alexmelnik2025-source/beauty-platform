import type { Locale, ShopCategory, ShopOffer, ShopProduct, ShopQuery } from '../../api';
import { baseName, filterMarketProducts, type MarketSelection } from '../../shop';

// Keep the salon product id on each raw row. CartPickup and visit reservations use that id.
export type StockItem = ShopProduct & {
  catalogProductId?: string | null;
  country?: string;
  channel?: Channel;
  /** From the server's own pages, where a card carries only its best offer. */
  sellerCount?: number;
  offerCount?: number;
};
/** A card of the catalogue, with how many sellers and offers stand behind it. */
export type CatalogProduct = ShopProduct & Pick<StockItem, 'sellerCount' | 'offerCount'>;
export type Channel = 'salon' | 'market';

// The pickup and courier choices apply to one salon, channel and country.
export function sellerKey(row: StockItem) {
  return JSON.stringify([row.offers[0]!.salon.slug, row.channel, row.country]);
}

export function offerRows(card: ShopProduct, country?: string): StockItem[] {
  return card.offers.map((offer) => ({
    ...card,
    channel: 'market',
    country,
    id: offer.productId,
    catalogProductId: card.id,
    offers: [offer],
    fromPriceGrosze: offer.priceGrosze,
  }));
}

export type Filters = MarketSelection & {
  salonName?: string;
  available?: boolean;
  currency?: string;
  min?: number;
  max?: number;
};

export function cardId(item: StockItem) {
  return item.catalogProductId ? 'catalog-' + item.catalogProductId : item.id;
}

export function groupProducts(rows: StockItem[]) {
  const groups = new Map<string, CatalogProduct>();
  for (const row of rows) {
    const id = cardId(row);
    let card = groups.get(id);
    if (!card) {
      card = { ...row, name: baseName(row.name, row.offers[0]?.variantLabel), id, offers: [] };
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

function validPrice(value: number | undefined): value is number {
  return value != null && Number.isSafeInteger(value) && value >= 0;
}

export function priceRange(rows: StockItem[]) {
  let currency: string | undefined;
  let min = Infinity,
    max = -Infinity;
  for (const row of rows) {
    for (const offer of row.offers ?? []) {
      if (!validPrice(offer.priceGrosze)) continue;
      currency ??= offer.currency;
      if (!currency || currency !== offer.currency) return;
      min = Math.min(min, offer.priceGrosze);
      max = Math.max(max, offer.priceGrosze);
    }
  }
  if (currency && min < max) return { min, max, currency };
}

// Match the lower thumb's stop when restoring crossed limits.
export function priceBounds({ min, max }: Filters) {
  const upper = validPrice(max) ? max : undefined;
  const lower = validPrice(min) ? Math.min(min, upper ?? min) : undefined;
  return { min: lower, max: upper };
}

/** Limits chosen in another country say nothing about prices in this one's money. */
export function priceIn(currency: string | undefined, filters: Filters): Filters {
  return currency && filters.currency && filters.currency !== currency
    ? { ...filters, min: undefined, max: undefined, currency: undefined }
    : filters;
}

// A hidden slider must never keep filtering stock in another currency.
export function priceSelection(filters: Filters, range: ReturnType<typeof priceRange>): Filters {
  if (filters.min == null && filters.max == null) return filters;
  if (!range || filters.currency !== range.currency)
    return { ...filters, min: undefined, max: undefined, currency: undefined };
  const clamp = (value: number | undefined) =>
    value == null ? undefined : Math.max(range.min, Math.min(range.max, value));
  const bounds = priceBounds(filters);
  const min = clamp(bounds.min),
    max = clamp(bounds.max);
  return min === filters.min && max === filters.max ? filters : { ...filters, min, max };
}

/** The same choices for the server, which looks at the whole catalogue and not at the pages read. */
export function serverFilters(filters: Filters): ShopQuery {
  const { min, max } = priceBounds(filters);
  return {
    sort: filters.price === 'low' ? 'priceAsc' : filters.price === 'high' ? 'priceDesc' : undefined,
    brand: filters.brand || undefined,
    salon: filters.salon || undefined,
    available: filters.available || undefined,
    minPriceGrosze: min,
    maxPriceGrosze: max,
  };
}

// Filter before grouping so a price, availability and salon always refer to the same offer.
export function catalogResults(
  rows: StockItem[],
  filters: Filters,
  category: ShopCategory | null,
  query: string,
  locale: Locale,
) {
  const { min, max } = priceBounds(filters);
  const search = query.trim().toLocaleLowerCase(locale);
  const matches: StockItem[] = [];
  for (const row of rows) {
    if (category && row.category !== category) continue;
    if (filters.brand && row.brand !== filters.brand) continue;
    const matchName =
      !search ||
      [row.name, row.brand].some((value) => value?.toLocaleLowerCase(locale).includes(search));
    const offers = (row.offers ?? []).filter(
      (o) =>
        validPrice(o.priceGrosze) &&
        (!filters.salon || o.salon.slug === filters.salon) &&
        (matchName || o.salon.name.toLocaleLowerCase(locale).includes(search)) &&
        (!filters.available || o.available) &&
        (min == null || o.priceGrosze >= min) &&
        (max == null || o.priceGrosze <= max),
    );
    if (offers.length) matches.push(offers.length === row.offers.length ? row : { ...row, offers });
  }
  const cards = groupProducts(matches);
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
