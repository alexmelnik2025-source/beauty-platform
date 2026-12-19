import { formatPrice } from './format';
import {
  ApiError,
  ClientApi,
  type Locale,
  type ClientAppointment,
  type ShopCategory,
  type ShopOffer,
  type ShopProduct,
  type ShopList,
  type TokenStore,
  type VisitProducts,
  type UsedProducts,
} from './api';
import { withNetworkTimeout } from './withNetworkTimeout';

/**
 * Task Q3 (screen 2): the "Sklep" tab of the client app. Plain helpers without React Native, so
 * they are tested with Vitest (test/shop.test.ts).
 */

/** The category chips, in the order the client sees them (same list as the API). */
export const SHOP_CATEGORIES: ShopCategory[] = [
  'hair_care',
  'styling',
  'beard',
  'skin_care',
  'tools',
  'accessories',
  'gifts',
  'other',
];

/** Offers the client can pick up now: available ones only, cheapest first (as the API sends). */
export function availableOffers(product: ShopProduct): ShopOffer[] {
  return product.offers.filter((o) => o.available);
}

/** Reflect a rejected pickup in both the detail view and the catalog summary. */
export function markOfferSoldOut(product: ShopProduct, offerId: string): ShopProduct {
  const offers = product.offers.map((offer) =>
    offer.productId === offerId ? { ...offer, available: false } : offer,
  );
  offers.sort((a, b) => Number(b.available) - Number(a.available) || a.priceGrosze - b.priceGrosze);
  return { ...product, offers, fromPriceGrosze: offers[0]?.priceGrosze ?? 0 };
}

/**
 * What one line under the product's name says: the one salon selling it, or how many do —
 * `null` when no salon has it right now (the card then says "Chwilowo brak").
 */
export function sellersLine(
  product: ShopProduct,
): { kind: 'one'; salon: string } | { kind: 'many'; n: number } | null {
  const offers = availableOffers(product);
  const first = offers[0];
  if (!first) return null;
  const salonCount = new Set(offers.map((o) => o.salon.slug)).size;
  return salonCount === 1
    ? { kind: 'one', salon: first.salon.name }
    : { kind: 'many', n: salonCount };
}

/** The currency of the cheapest available offer (the API's `fromPriceGrosze` is in it). */
export function fromCurrency(product: ShopProduct): string {
  return (availableOffers(product)[0] ?? product.offers[0])?.currency ?? 'PLN';
}

/**
 * Task Q3: "Odbiorę przy wizycie" from a product's page — my soonest visit at this salon that a
 * product can still be put aside for (confirmed and not started yet, as the API checks); `null`
 * when there is none, and the offer then shows only "Umów wizytę".
 */
export function nextVisitAt(
  visits: ClientAppointment[],
  salonSlug: string,
  now = Date.now(),
): ClientAppointment | null {
  let best: ClientAppointment | null = null;
  for (const v of visits) {
    if (v.salon.slug !== salonSlug || v.status !== 'confirmed') continue;
    const start = Date.parse(v.start);
    if (!(start > now)) continue;
    if (!best || start < Date.parse(best.start)) best = v;
  }
  return best;
}

/** Keep recent reads across a quick return. Rejections and invalidated reads can be retried. */
export function recentReads<T>(keep?: (value: T) => boolean) {
  const clients = new WeakMap<ClientApi, Map<string, { result: Promise<T>; until: number }>>();
  function clear(api: ClientApi, key?: string) {
    if (key === undefined) clients.delete(api);
    else clients.get(api)?.delete(key);
  }
  function read(api: ClientApi, key: string, fetchData: () => Promise<T>) {
    let entries = clients.get(api);
    if (!entries) {
      entries = new Map();
      clients.set(api, entries);
    }
    const cached = entries.get(key);
    if (cached && cached.until > Date.now()) return cached.result;
    const result = fetchData();
    entries.delete(key);
    if (entries.size >= 32) entries.delete(entries.keys().next().value!);
    entries.set(key, { result, until: Date.now() + 30_000 });
    const discard = () => {
      if (entries.get(key)?.result === result) entries.delete(key);
    };
    void result.then((value) => {
      if (keep && !keep(value)) discard();
    }, discard);
    return result;
  }
  return { read, clear };
}

export const catalogPages = recentReads<ShopList>();
export const visitProductLists = recentReads<VisitProducts>();
export const usedProductLists = recentReads<UsedProducts>((list) => list.products.length > 0);

/** A reservation changes availability in the catalog and in both types of visit card. */
export function invalidateProductLists(api: ClientApi) {
  catalogPages.clear(api);
  visitProductLists.clear(api);
  usedProductLists.clear(api);
}

/** Use the existing public shop endpoint and error handling with a cancellable transport. */
export function searchShop(
  baseUrl: string,
  store: TokenStore,
  query: Parameters<ClientApi['shop']>[0],
  signal: AbortSignal,
) {
  const publicApi = new ClientApi(baseUrl, store, (url, init) => fetch(url, { ...init, signal }));
  return withNetworkTimeout(publicApi.shop(query));
}

export function deliveryFee(
  offer: Pick<ShopOffer, 'priceGrosze' | 'shippingPriceGrosze' | 'freeShippingFromGrosze'>,
) {
  return offer.freeShippingFromGrosze != null && offer.priceGrosze >= offer.freeShippingFromGrosze
    ? 0
    : (offer.shippingPriceGrosze ?? 0);
}

export function trackingLink(carrier: string | null, number: string | null) {
  const bases: Record<string, string> = {
    inpost: 'https://inpost.pl/sledzenie-przesylek?number=',
    dpd: 'https://tracktrace.dpd.com.pl/parcelDetails?p1=',
    poczta_polska: 'https://emonitoring.poczta-polska.pl/?numer=',
  };
  return carrier && Object.hasOwn(bases, carrier) && number
    ? bases[carrier] + encodeURIComponent(number)
    : null;
}

export function salonShopProduct(
  salon: ShopOffer['salon'],
  { products, ...terms }: Awaited<ReturnType<ClientApi['salonProducts']>>,
  product: (typeof products)[number],
) {
  return {
    ...product,
    offers: [
      {
        ...terms,
        salon,
        ...(product.courier === false
          ? { fulfillment: terms.fulfillment.filter((method) => method !== 'shipping') }
          : {}),
        ...(product.variantLabel
          ? { variantLabel: product.variantLabel, variantPhotoId: product.photoId ?? undefined }
          : {}),
        ...(product.compareAtPriceGrosze
          ? { compareAtPriceGrosze: product.compareAtPriceGrosze }
          : {}),
        productId: product.id,
        available: product.available,
        priceGrosze: product.priceGrosze,
      },
    ],
  };
}

export function baseName(name: string, label?: string) {
  const suffix = ' · ' + label;
  return label && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
}
export function sizeName(name: string, offer: ShopOffer) {
  return offer.variantLabel
    ? baseName(name, offer.variantLabel) + ' · ' + offer.variantLabel
    : name;
}
type SalonRow = Awaited<ReturnType<ClientApi['salonProducts']>>['products'][number];
export function salonCards(rows: SalonRow[]) {
  const cards = new Map<string, SalonRow>();
  for (const row of rows) {
    const key = row.variantLabel && row.catalogProductId ? row.catalogProductId : row.id;
    const before = cards.get(key);
    if (
      !before ||
      Number(row.available) > Number(before.available) ||
      (row.available === before.available && row.priceGrosze < before.priceGrosze)
    )
      cards.set(key, row);
  }
  return [...cards.values()];
}

/** The market uses the same salon offers as the shop on a salon's page. */
export async function clientMarket(
  api: ClientApi,
  recent: { slug: string; name: string }[],
  signedIn: boolean,
  signal: AbortSignal,
  onProducts: (products: ShopProduct[]) => void,
): Promise<ShopProduct[]> {
  const salons = new Map<string, ShopOffer['salon']>();
  for (const salon of recent) salons.set(salon.slug, { ...salon, city: '', addressLine: '' });
  if (signedIn) {
    const [favorites, upcoming, past] = await Promise.all([
      api.favorites(),
      api.appointments('upcoming'),
      api.appointments('past'),
    ]);
    for (const salon of [
      ...favorites.items,
      ...upcoming.items.map((v) => v.salon),
      ...past.items.map((v) => v.salon),
    ]) {
      salons.set(salon.slug, salon);
    }
  }
  const products: ShopProduct[] = [];
  let failure: unknown;
  for (const salon of salons.values()) {
    if (signal.aborted) break;
    try {
      const shop = await api.salonProducts(salon.slug, signal);
      for (const item of shop.products) {
        if (item.inMarketplace === false) continue;
        products.push({
          ...salonShopProduct(salon, shop, item),
          category: item.category ?? 'other',
          ean: null,
          fromPriceGrosze: item.priceGrosze,
        });
      }
      if (!signal.aborted) onProducts([...products]);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) failure = error;
    }
  }
  if (failure) throw failure;
  return products;
}

export const marketText = {
  pl: {
    title: 'Market',
    cart: 'Koszyk',
    add: 'Dodaj do koszyka',
    remove: 'Usuń z koszyka',
    empty: 'Koszyk jest pusty',
  },
  en: {
    title: 'Market',
    cart: 'Basket',
    add: 'Add to basket',
    remove: 'Remove from basket',
    empty: 'Your basket is empty',
  },
  uk: {
    title: 'Market',
    cart: 'Кошик',
    add: 'Додати до кошика',
    remove: 'Видалити з кошика',
    empty: 'Кошик порожній',
  },
  ru: {
    title: 'Market',
    cart: 'Корзина',
    add: 'Добавить в корзину',
    remove: 'Убрать из корзины',
    empty: 'Корзина пуста',
  },
  tr: {
    title: 'Market',
    cart: 'Sepet',
    add: 'Sepete ekle',
    remove: 'Sepetten çıkar',
    empty: 'Sepetiniz boş',
  },
  sq: {
    title: 'Market',
    cart: 'Shporta',
    add: 'Shto në shportë',
    remove: 'Hiq nga shporta',
    empty: 'Shporta është bosh',
  },
} satisfies Record<Locale, Record<'title' | 'cart' | 'add' | 'remove' | 'empty', string>>;

export type MarketSelection = Record<'brand' | 'salon' | 'price', string>;
export const emptyMarketSelection: MarketSelection = { brand: '', salon: '', price: '' };

export function filterMarketProducts(
  items: ShopProduct[],
  filters: MarketSelection,
  category: ShopCategory | null,
  search: string,
  locale: Locale,
) {
  const visible = items.filter(
    (item) =>
      (!filters.brand || item.brand === filters.brand) &&
      (!filters.salon || item.offers.some(({ salon }) => salon.slug === filters.salon)) &&
      (!category || item.category === category) &&
      [item.name, item.brand, item.offers[0]?.salon.name].some((value) =>
        value?.toLocaleLowerCase(locale).includes(search),
      ),
  );
  if (filters.price)
    visible.sort(
      (a, b) =>
        fromCurrency(a).localeCompare(fromCurrency(b)) ||
        (filters.price === 'low' ? 1 : -1) * (a.fromPriceGrosze - b.fromPriceGrosze),
    );
  return visible;
}

export function marketCategories(items: Pick<ShopProduct, 'category'>[]) {
  const present = new Set(items.map((item) => item.category));
  return SHOP_CATEGORIES.filter((category) => present.has(category));
}

export function marketPrice(amount: number, currency: string, locale: Locale) {
  if (currency !== 'PLN') return formatPrice(amount, currency, locale);
  return (
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: amount % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    }).format(amount / 100) + ' zł'
  );
}

export function basketTotals(items: ShopProduct[]) {
  const totals = new Map<string, number>();
  for (const product of items) {
    const offer = product.offers[0];
    if (offer) totals.set(offer.currency, (totals.get(offer.currency) ?? 0) + offer.priceGrosze);
  }
  return totals;
}

export const cartText = {
  pl: {
    count: 'Liczba produktów',
    pickup: 'Odbiorę w salonie',
    visit: 'Dodaj do wizyty',
    hold: 'Odłóż do odbioru',
    booking: 'Ten produkt wymaga rezerwacji wizyty.',
  },
  en: {
    count: 'Items',
    pickup: 'Pick up at the salon',
    visit: 'Add to visit',
    hold: 'Set aside for pickup',
    booking: 'This product requires a booked visit.',
  },
  uk: {
    count: 'Кількість товарів',
    pickup: 'Заберу в салоні',
    visit: 'Додати до візиту',
    hold: 'Відкласти для самовивозу',
    booking: 'Для цього товару потрібен запис на візит.',
  },
  ru: {
    count: 'Количество товаров',
    pickup: 'Заберу в салоне',
    visit: 'Добавить к визиту',
    hold: 'Отложить для самовывоза',
    booking: 'Для этого товара нужна запись на визит.',
  },
  tr: {
    count: 'Ürün sayısı',
    pickup: 'Salondan teslim alacağım',
    visit: 'Randevuya ekle',
    hold: 'Teslim almak için ayır',
    booking: 'Bu ürün için randevu almanız gerekiyor.',
  },
  sq: {
    count: 'Numri i produkteve',
    pickup: 'Do ta marr në sallon',
    visit: 'Shto te vizita',
    hold: 'Rezervo për tërheqje',
    booking: 'Për këtë produkt duhet të rezervoni një vizitë.',
  },
} satisfies Record<Locale, Record<'count' | 'pickup' | 'visit' | 'hold' | 'booking', string>>;
