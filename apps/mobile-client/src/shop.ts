import { dollarTag, formatPrice, LOCALE_TAGS } from './format';
import {
  ClientApi,
  type Locale,
  type MarketCountry,
  type ClientAppointment,
  type ShopCategory,
  type ShopOffer,
  type ShopProduct,
  type ShopList,
  type TokenStore,
  type VisitProducts,
  type UsedProducts,
} from './api';
import { visitMemory } from './visitMemory';
import { withNetworkTimeout } from './withNetworkTimeout';
import { americanWords } from './us';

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

function productOffers(product: ShopProduct) {
  return Array.isArray(product.offers) ? product.offers : [];
}

/** Offers the client can pick up now: available ones only, cheapest first (as the API sends). */
export function availableOffers(product: ShopProduct): ShopOffer[] {
  return productOffers(product).filter((o) => o?.available);
}

type StockPrice = Pick<ShopOffer, 'available' | 'priceGrosze'>;

// Partial responses can omit stock or price. A quoted zero is still a valid price.
function byStockAndPrice(a: StockPrice, b: StockPrice) {
  const stock = Number(Boolean(b.available)) - Number(Boolean(a.available));
  if (stock) return stock;
  if (a.priceGrosze == null) return b.priceGrosze == null ? 0 : 1;
  if (b.priceGrosze == null) return -1;
  return a.priceGrosze - b.priceGrosze;
}

/** Reflect a rejected pickup in both the detail view and the catalog summary. */
export function markOfferSoldOut(product: ShopProduct, offerId: string): ShopProduct {
  const offers = productOffers(product)
    .filter(Boolean)
    .map((offer) => (offer.productId === offerId ? { ...offer, available: false } : offer));
  offers.sort(byStockAndPrice);
  return { ...product, offers, fromPriceGrosze: offers[0]?.priceGrosze ?? 0 };
}

/**
 * What one line under the product's name says: the one salon selling it, or how many do —
 * `null` when no salon has it right now (the card then says "Chwilowo brak").
 */
export function sellersLine(
  product: ShopProduct,
): { kind: 'one'; salon: string } | { kind: 'many'; n: number } | null {
  const offers = availableOffers(product).filter((o) => o.salon?.slug && o.salon.name);
  const first = offers[0];
  if (!first) return null;
  const salonCount = new Set(offers.map((o) => o.salon.slug)).size;
  return salonCount === 1
    ? { kind: 'one', salon: first.salon.name }
    : { kind: 'many', n: salonCount };
}

/** The currency of the cheapest available offer (the API's `fromPriceGrosze` is in it). */
export function fromCurrency(product: ShopProduct): string {
  return (availableOffers(product)[0] ?? product.offers?.[0])?.currency ?? 'PLN';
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
  visitMemory(api)?.productsChanged();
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
          ? {
              compareAtPriceGrosze: product.compareAtPriceGrosze,
              lowestPrice30dGrosze: product.lowestPrice30dGrosze,
            }
          : {}),
        checkoutSeller: product.checkoutSeller,
        productId: product.id,
        marketOfferId: product.marketOfferId,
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
    if (!before || byStockAndPrice(row, before) < 0) cards.set(key, row);
  }
  return [...cards.values()];
}

export const marketText = {
  pl: {
    title: 'Market',
    cart: 'Koszyk',
    add: 'Dodaj do koszyka',
    remove: 'Usuń z koszyka',
    empty: 'Koszyk jest pusty',
  },
  en: americanWords(
    {
      title: 'Market',
      cart: 'Basket',
      add: 'Add to basket',
      remove: 'Remove from basket',
      empty: 'Your basket is empty',
    },
    { cart: 'Cart', add: 'Add to cart', remove: 'Remove from cart', empty: 'Your cart is empty' },
  ),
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
  lt: {
    title: 'Market',
    cart: 'Krepšelis',
    add: 'Įdėti į krepšelį',
    remove: 'Pašalinti iš krepšelio',
    empty: 'Krepšelis tuščias',
  },
  de: {
    title: 'Market',
    cart: 'Warenkorb',
    add: 'In den Warenkorb',
    remove: 'Aus dem Warenkorb entfernen',
    empty: 'Der Warenkorb ist leer',
  },
  fr: {
    title: 'Market',
    cart: 'Panier',
    add: 'Ajouter au panier',
    remove: 'Retirer du panier',
    empty: 'Le panier est vide',
  },
  es: americanWords(
    {
      title: 'Market',
      cart: 'Cesta',
      add: 'Añadir a la cesta',
      remove: 'Quitar de la cesta',
      empty: 'La cesta está vacía',
    },
    {
      cart: 'Carrito',
      add: 'Agregar al carrito',
      remove: 'Quitar del carrito',
      empty: 'El carrito está vacío',
    },
  ),
  it: {
    title: 'Market',
    cart: 'Carrello',
    add: 'Aggiungi al carrello',
    remove: 'Rimuovi dal carrello',
    empty: 'Il carrello è vuoto',
  },
  pt: {
    title: 'Market',
    cart: 'Carrinho',
    add: 'Adicionar ao carrinho',
    remove: 'Remover do carrinho',
    empty: 'O carrinho está vazio',
  },
  lv: {
    title: 'Market',
    cart: 'Grozs',
    add: 'Pievienot grozam',
    remove: 'Izņemt no groza',
    empty: 'Grozs ir tukšs',
  },
  et: {
    title: 'Market',
    cart: 'Ostukorv',
    add: 'Lisa ostukorvi',
    remove: 'Eemalda ostukorvist',
    empty: 'Ostukorv on tühi',
  },
  cs: {
    title: 'Market',
    cart: 'Košík',
    add: 'Přidat do košíku',
    remove: 'Odebrat z košíku',
    empty: 'Košík je prázdný',
  },
  sk: {
    title: 'Market',
    cart: 'Košík',
    add: 'Pridať do košíka',
    remove: 'Odstrániť z košíka',
    empty: 'Košík je prázdny',
  },
  nl: {
    title: 'Market',
    cart: 'Winkelmand',
    add: 'In winkelmand',
    remove: 'Uit winkelmand verwijderen',
    empty: 'Je winkelmand is leeg',
  },
  ro: {
    title: 'Market',
    cart: 'Coș',
    add: 'Adaugă în coș',
    remove: 'Scoate din coș',
    empty: 'Coșul este gol',
  },
  bg: {
    title: 'Market',
    cart: 'Количка',
    add: 'Добавяне в количката',
    remove: 'Премахване от количката',
    empty: 'Количката е празна',
  },
  hr: {
    title: 'Market',
    cart: 'Košarica',
    add: 'Dodaj u košaricu',
    remove: 'Ukloni iz košarice',
    empty: 'Košarica je prazna',
  },
  sl: {
    title: 'Market',
    cart: 'Košarica',
    add: 'Dodaj v košarico',
    remove: 'Odstrani iz košarice',
    empty: 'Košarica je prazna',
  },
  da: {
    title: 'Market',
    cart: 'Kurv',
    add: 'Læg i kurven',
    remove: 'Fjern fra kurven',
    empty: 'Kurven er tom',
  },
  sv: {
    title: 'Market',
    cart: 'Varukorg',
    add: 'Lägg i varukorgen',
    remove: 'Ta bort ur varukorgen',
    empty: 'Varukorgen är tom',
  },
  fi: {
    title: 'Market',
    cart: 'Ostoskori',
    add: 'Lisää ostoskoriin',
    remove: 'Poista ostoskorista',
    empty: 'Ostoskori on tyhjä',
  },
  el: {
    title: 'Market',
    cart: 'Καλάθι',
    add: 'Προσθήκη στο καλάθι',
    remove: 'Αφαίρεση από το καλάθι',
    empty: 'Το καλάθι είναι άδειο',
  },
  hu: {
    title: 'Market',
    cart: 'Kosár',
    add: 'Kosárba teszem',
    remove: 'Eltávolítás a kosárból',
    empty: 'A kosár üres',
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
      item != null &&
      (!filters.brand || item.brand === filters.brand) &&
      (!filters.salon || productOffers(item).some((o) => o?.salon?.slug === filters.salon)) &&
      (!category || item.category === category) &&
      ([item.name, item.brand].some((value) => value?.toLocaleLowerCase(locale).includes(search)) ||
        productOffers(item)
          .find((o) => o?.salon?.name)
          ?.salon.name.toLocaleLowerCase(locale)
          .includes(search)),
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
  const present = new Set(items.map((item) => item?.category));
  return SHOP_CATEGORIES.filter((category) => present.has(category));
}

function marketSymbol(currency: string, language: string) {
  if (currency === 'PLN') return 'zł';
  if (currency === 'EUR') return '€';
  // Older Hermes versions reject narrowSymbol. Strip only the zero and direction marks.
  for (const currencyDisplay of ['narrowSymbol', 'symbol'] as const) {
    try {
      const zero = new Intl.NumberFormat(language, {
        style: 'currency',
        currency,
        currencyDisplay,
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      }).format(0);
      return zero.replace(/[\p{Nd}\u061c\u200e\u200f]/gu, '').trim() || currency;
    } catch {
      // Retry with the standard symbol, then fall back to the ISO code.
    }
  }
  return currency;
}

// Currency symbols are added separately. Only the locale and fraction digits
// affect the formatter shared by product cards.
const marketNumbers = new Map<string, Intl.NumberFormat>();

/** Localize the number for the reader, keeping the market's unit and currency symbol. */
export function marketPrice(
  amount: number,
  currency: string,
  locale: Locale,
  settings?: Pick<MarketCountry, 'currency' | 'currencyPrecision' | 'defaultLanguage'>,
) {
  // A different market must never relabel an existing offer.
  if (
    !Number.isFinite(amount) ||
    (settings && settings.currency !== currency) ||
    !/^[A-Z]{3}$/.test(currency) ||
    // The shop of a US salon: "$12.34", like its services.
    (!settings && dollarTag(currency, locale))
  )
    return formatPrice(amount, currency, locale);
  // Unconfigured legacy offers are denominated in hundredths by the shop API.
  const precision = settings?.currencyPrecision ?? 2;
  const scale = 10 ** precision;
  const minimumFractionDigits = amount % scale ? precision : 0;
  const key = `${locale}:${minimumFractionDigits}:${precision}`;
  let number = marketNumbers.get(key);
  if (!number) {
    number = new Intl.NumberFormat(LOCALE_TAGS[locale], {
      minimumFractionDigits,
      maximumFractionDigits: precision,
    });
    marketNumbers.set(key, number);
  }
  // As in formatPrice, keep minor units separate when division could lose digits.
  const remainder = amount % scale;
  const formatted =
    remainder && Number.isSafeInteger(amount) && Math.abs(amount) > 2 ** 32
      ? number.format((amount - remainder) / scale).slice(0, -precision) +
        String(Math.abs(remainder)).padStart(precision, '0')
      : number.format(amount / scale);
  return formatted + ' ' + marketSymbol(currency, settings?.defaultLanguage ?? 'en');
}

export function basketTotals(items: ShopProduct[]) {
  const totals = new Map<string, number>();
  for (const product of items) {
    const offer = product?.offers?.[0];
    if (offer?.currency && Number.isFinite(offer.priceGrosze))
      totals.set(offer.currency, (totals.get(offer.currency) ?? 0) + offer.priceGrosze);
  }
  return totals;
}

export type Basket = ReadonlyMap<string, number>;

export function setQuantity(basket: Basket, id: string, quantity: number, replacement = id) {
  const next = new Map(basket);
  next.delete(id);
  if (quantity > 0) next.set(replacement, Math.min(999, quantity));
  return next;
}

/** The server's Market basket is kept by offer, the basket on this device by product. */
export function inBasket(basket: Basket, offer: ShopOffer) {
  return basket.has(offer.productId) || (!!offer.marketOfferId && basket.has(offer.marketOfferId));
}

export function basketCount(basket: Basket) {
  return Array.from(basket.values()).reduce((sum, n) => sum + n, 0);
}

/** Raw Market rows have one offer each. Checkout groups them by seller before pricing. */
export function sellerOrder(products: ShopProduct[], basket: Basket) {
  const offer = products[0]!.offers[0]!;
  let subtotal = 0;
  const items = products.map((product) => {
    const row = product.offers[0]!;
    const quantity = basket.get(product.id)!;
    subtotal += row.priceGrosze * quantity;
    return { productId: row.productId, quantity };
  });
  const courier = products.every((row) => row.offers[0]?.fulfillment?.includes('shipping'));
  const fee = courier ? deliveryFee({ ...offer, priceGrosze: subtotal }) : 0;
  // Receipts and retry matching use the salon product ID. Only the Market basket
  // checks out with the published offer reference (older servers omit it).
  const checkoutItems = items.map(({ productId, quantity }, index) => ({
    productId: products[index]!.offers[0]!.marketOfferId ?? productId,
    quantity,
  }));
  const deliveryItems = checkoutItems.map((item, index) => ({
    ...item,
    expectedPriceGrosze: products[index]!.offers[0]!.priceGrosze,
  }));
  return { offer, items, checkoutItems, deliveryItems, subtotal, courier, fee };
}

export type SellerOrder = ReturnType<typeof sellerOrder>;

export const cartText = {
  pl: {
    pickup: 'Odbiór w punkcie',
    address: 'Adres dostawy',
    when: 'Kiedy odbiorę',
    collection: 'Odbiór',
    delivery: 'Dostawa',
    total: 'Razem',
    close: 'Zamknij koszyk',
    increase: 'Zwiększ ilość',
    decrease: 'Zmniejsz ilość',
  },
  en: americanWords(
    {
      pickup: 'Pickup at a collection point',
      address: 'Delivery address',
      when: 'When to pick up',
      collection: 'Pickup',
      delivery: 'Delivery',
      total: 'Total',
      close: 'Close basket',
      increase: 'Increase quantity',
      decrease: 'Decrease quantity',
    },
    { close: 'Close cart' },
  ),
  uk: {
    pickup: 'Забрати в пункті',
    address: 'Адреса доставки',
    when: 'Коли заберу',
    collection: 'Самовивіз',
    delivery: 'Доставка',
    total: 'Разом',
    close: 'Закрити кошик',
    increase: 'Збільшити кількість',
    decrease: 'Зменшити кількість',
  },
  ru: {
    pickup: 'Забрать в пункте',
    address: 'Адрес доставки',
    when: 'Когда заберу',
    collection: 'Получение',
    delivery: 'Доставка',
    total: 'Итого',
    close: 'Закрыть корзину',
    increase: 'Увеличить количество',
    decrease: 'Уменьшить количество',
  },
  tr: {
    pickup: 'Teslim noktasından al',
    address: 'Teslimat adresi',
    when: 'Ne zaman alacağım',
    collection: 'Teslim alma',
    delivery: 'Teslimat',
    total: 'Toplam',
    close: 'Sepeti kapat',
    increase: 'Adedi artır',
    decrease: 'Adedi azalt',
  },
  sq: {
    pickup: 'Tërheqje në pikë',
    address: 'Adresa e dërgesës',
    when: 'Kur do ta marr',
    collection: 'Tërheqja',
    delivery: 'Dërgesa',
    total: 'Gjithsej',
    close: 'Mbyll shportën',
    increase: 'Rrit sasinë',
    decrease: 'Ul sasinë',
  },
  lt: {
    pickup: 'Atsiėmimas vietoje',
    address: 'Pristatymo adresas',
    when: 'Kada atsiimsiu',
    collection: 'Atsiėmimas',
    delivery: 'Pristatymas',
    total: 'Iš viso',
    close: 'Uždaryti krepšelį',
    increase: 'Padidinti kiekį',
    decrease: 'Sumažinti kiekį',
  },
  de: {
    pickup: 'Abholung vor Ort',
    address: 'Lieferadresse',
    when: 'Wann ich abhole',
    collection: 'Abholung',
    delivery: 'Lieferung',
    total: 'Gesamt',
    close: 'Warenkorb schließen',
    increase: 'Menge erhöhen',
    decrease: 'Menge verringern',
  },
  fr: {
    pickup: 'Retrait sur place',
    address: 'Adresse de livraison',
    when: 'Quand je retire',
    collection: 'Retrait',
    delivery: 'Livraison',
    total: 'Total',
    close: 'Fermer le panier',
    increase: 'Augmenter la quantité',
    decrease: 'Réduire la quantité',
  },
  es: americanWords(
    {
      pickup: 'Recogida en el local',
      address: 'Dirección de envío',
      when: 'Cuándo recojo',
      collection: 'Recogida',
      delivery: 'Envío',
      total: 'Total',
      close: 'Cerrar la cesta',
      increase: 'Aumentar la cantidad',
      decrease: 'Reducir la cantidad',
    },
    { close: 'Cerrar el carrito' },
  ),
  it: {
    pickup: 'Ritiro in sede',
    address: 'Indirizzo di consegna',
    when: 'Quando ritiro',
    collection: 'Ritiro',
    delivery: 'Consegna',
    total: 'Totale',
    close: 'Chiudi carrello',
    increase: 'Aumenta quantità',
    decrease: 'Riduci quantità',
  },
  pt: {
    pickup: 'Levantamento no local',
    address: 'Morada de entrega',
    when: 'Quando levanto',
    collection: 'Levantamento',
    delivery: 'Entrega',
    total: 'Total',
    close: 'Fechar o carrinho',
    increase: 'Aumentar a quantidade',
    decrease: 'Reduzir a quantidade',
  },
  lv: {
    pickup: 'Saņemšana izsniegšanas punktā',
    address: 'Piegādes adrese',
    when: 'Kad saņemšu',
    collection: 'Saņemšana',
    delivery: 'Piegāde',
    total: 'Kopā',
    close: 'Aizvērt grozu',
    increase: 'Palielināt daudzumu',
    decrease: 'Samazināt daudzumu',
  },
  et: {
    pickup: 'Kättesaamine kohapeal',
    address: 'Tarneaadress',
    when: 'Millal järele tulen',
    collection: 'Kättesaamine',
    delivery: 'Tarne',
    total: 'Kokku',
    close: 'Sulge ostukorv',
    increase: 'Suurenda kogust',
    decrease: 'Vähenda kogust',
  },
  cs: {
    pickup: 'Vyzvednutí na místě',
    address: 'Doručovací adresa',
    when: 'Kdy vyzvednu',
    collection: 'Vyzvednutí',
    delivery: 'Doručení',
    total: 'Celkem',
    close: 'Zavřít košík',
    increase: 'Zvýšit množství',
    decrease: 'Snížit množství',
  },
  sk: {
    pickup: 'Vyzdvihnutie na mieste',
    address: 'Adresa doručenia',
    when: 'Kedy si to vyzdvihnem',
    collection: 'Vyzdvihnutie',
    delivery: 'Doručenie',
    total: 'Spolu',
    close: 'Zavrieť košík',
    increase: 'Zvýšiť množstvo',
    decrease: 'Znížiť množstvo',
  },
  nl: {
    pickup: 'Afhalen bij een afhaalpunt',
    address: 'Bezorgadres',
    when: 'Wanneer ik afhaal',
    collection: 'Afhalen',
    delivery: 'Bezorging',
    total: 'Totaal',
    close: 'Winkelmand sluiten',
    increase: 'Aantal verhogen',
    decrease: 'Aantal verlagen',
  },
  ro: {
    pickup: 'Ridicare personală',
    address: 'Adresa de livrare',
    when: 'Când ridic',
    collection: 'Ridicare',
    delivery: 'Livrare',
    total: 'Total',
    close: 'Închide coșul',
    increase: 'Mărește cantitatea',
    decrease: 'Micșorează cantitatea',
  },
  bg: {
    pickup: 'Вземане от пункт',
    address: 'Адрес за доставка',
    when: 'Кога ще го взема',
    collection: 'Вземане',
    delivery: 'Доставка',
    total: 'Общо',
    close: 'Затваряне на количката',
    increase: 'Увеличаване на количеството',
    decrease: 'Намаляване на количеството',
  },
  hr: {
    pickup: 'Osobno preuzimanje',
    address: 'Adresa dostave',
    when: 'Kada preuzimam',
    collection: 'Preuzimanje',
    delivery: 'Dostava',
    total: 'Ukupno',
    close: 'Zatvori košaricu',
    increase: 'Povećaj količinu',
    decrease: 'Smanji količinu',
  },
  sl: {
    pickup: 'Osebni prevzem',
    address: 'Naslov za dostavo',
    when: 'Kdaj prevzamem',
    collection: 'Prevzem',
    delivery: 'Dostava',
    total: 'Skupaj',
    close: 'Zapri košarico',
    increase: 'Povečaj količino',
    decrease: 'Zmanjšaj količino',
  },
  da: {
    pickup: 'Afhentning på afhentningssted',
    address: 'Leveringsadresse',
    when: 'Hvornår jeg henter',
    collection: 'Afhentning',
    delivery: 'Levering',
    total: 'I alt',
    close: 'Luk kurven',
    increase: 'Flere stk.',
    decrease: 'Færre stk.',
  },
  sv: {
    pickup: 'Hämtning på utlämningsställe',
    address: 'Leveransadress',
    when: 'När jag hämtar',
    collection: 'Hämtning',
    delivery: 'Leverans',
    total: 'Totalt',
    close: 'Stäng varukorgen',
    increase: 'Öka antalet',
    decrease: 'Minska antalet',
  },
  fi: {
    pickup: 'Nouto noutopisteestä',
    address: 'Toimitusosoite',
    when: 'Milloin noudan',
    collection: 'Nouto',
    delivery: 'Toimitus',
    total: 'Yhteensä',
    close: 'Sulje ostoskori',
    increase: 'Lisää määrää',
    decrease: 'Vähennä määrää',
  },
  el: {
    pickup: 'Παραλαβή από σημείο',
    address: 'Διεύθυνση παράδοσης',
    when: 'Πότε θα παραλάβω',
    collection: 'Παραλαβή',
    delivery: 'Παράδοση',
    total: 'Σύνολο',
    close: 'Κλείσιμο καλαθιού',
    increase: 'Αύξηση ποσότητας',
    decrease: 'Μείωση ποσότητας',
  },
  hu: {
    pickup: 'Átvétel átvételi ponton',
    address: 'Szállítási cím',
    when: 'Mikor veszem át',
    collection: 'Átvétel',
    delivery: 'Szállítás',
    total: 'Összesen',
    close: 'Kosár bezárása',
    increase: 'Mennyiség növelése',
    decrease: 'Mennyiség csökkentése',
  },
} satisfies Record<
  Locale,
  Record<
    | 'pickup'
    | 'address'
    | 'when'
    | 'collection'
    | 'delivery'
    | 'total'
    | 'close'
    | 'increase'
    | 'decrease',
    string
  >
>;
