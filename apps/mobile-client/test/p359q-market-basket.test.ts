import { afterEach, expect, it, vi } from 'vitest';
import {
  ClientApi,
  type MarketBasket,
  type MarketCountry,
  type ShopOffer,
  type ShopProduct,
} from '../src/api';
import { marketUnavailable } from '../src/clientMarket';
import { quantityOf, SharedBasket } from '../src/screens/market/sharedBasket';
import {
  availableOffers,
  basketCount,
  inBasket,
  markOfferSoldOut,
  sellerOrder,
  setQuantity,
} from '../src/shop';
import { marketRequests, type SavedMerge } from '../src/storage';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/config', () => ({ WEB_URL: '' }));
afterEach(() => {
  vi.unstubAllGlobals();
});

function offer(slug: string, priceGrosze: number): ShopOffer {
  return {
    productId: slug + '-oil',
    marketOfferId: slug + '-listing',
    priceGrosze,
    currency: 'PLN',
    available: true,
    salon: { slug, name: slug, city: 'Warszawa', addressLine: 'Prosta 1' },
    fulfillment: ['pickup_at_salon'],
  };
}

it('moves a full line to another salon after a sellout without moving the other products', () => {
  const west = offer('west', 100);
  const east = offer('east', 120);
  const oil: ShopProduct = {
    id: west.productId,
    name: 'Oil',
    category: 'hair_care',
    photoId: null,
    brand: null,
    description: null,
    ean: null,
    fromPriceGrosze: 100,
    offers: [west, east],
  };
  const full = new Map([
    [west.productId, 999],
    ['balm', 999],
  ]);
  const updated = markOfferSoldOut(oil, west.productId);
  expect(availableOffers(updated)).toEqual([east]);
  expect(inBasket(full, east)).toBe(false);

  const next = setQuantity(full, west.productId, full.get(west.productId)!, east.productId);
  expect(inBasket(next, west)).toBe(false);
  expect(inBasket(next, east)).toBe(true);
  expect(next.get('balm')).toBe(999);
  expect(basketCount(next)).toBe(1998);
  expect(sellerOrder([{ ...updated, id: east.productId, offers: [east] }], next)).toMatchObject({
    subtotal: 119880,
    items: [{ productId: 'east-oil', quantity: 999 }],
    checkoutItems: [{ productId: 'east-listing', quantity: 999 }],
  });
  expect(availableOffers(markOfferSoldOut(updated, east.productId))).toEqual([]);
  expect(availableOffers(oil)).toEqual([west, east]);
});

it('allows a second market with the same currency only before an explicit country choice', () => {
  const lv: MarketCountry = {
    country: 'LV',
    name: 'Latvija',
    defaultLanguage: 'lv',
    currency: 'EUR',
    currencyPrecision: 2,
    addressFields: ['city', 'street', 'postalCode'],
    phonePrefix: '+371',
    postalCodePattern: '^LV-[0-9]{4}$',
    localPhonePattern: '^[0-9]{8}$',
  };
  const lt = { ...lv, country: 'LT', name: 'Lietuva', phonePrefix: '+370' };
  const profile = { countries: [lv, lt], selection: null };
  expect(marketUnavailable(profile, undefined, 'EUR', 'LV')).toBe(false);
  expect(marketUnavailable({ ...profile, countries: [lv] }, undefined, 'EUR', 'LV')).toBe(true);
  const selected = { ...profile, selection: { country: 'LV', address: null } };
  expect(marketUnavailable(selected, undefined, 'EUR', 'LV')).toBe(true);
});

const empty: MarketBasket = {
  revision: 8,
  country: 'PL',
  currency: 'PLN',
  parts: [],
  unavailable: [],
  totalGrosze: 0,
  calculation: null,
};
const soldOut: MarketBasket = {
  ...empty,
  revision: 7,
  unavailable: [
    { marketOfferId: 'oil', name: 'Oil', salon: 'West', quantity: 2, reason: 'sold_out' },
  ],
};

function setup() {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const onMerged = vi.fn();
  const open = (guest: SavedMerge['items'] = []) =>
    new SharedBasket({
      api,
      personId: 'client',
      store: marketRequests,
      guest,
      onMerged,
      onEnded: vi.fn(),
    });
  return { api, open, onMerged };
}

it('retains the sold-out quantity until retry confirms an empty basket with a complete response', async () => {
  const { api, open } = setup();
  vi.spyOn(api, 'marketBasket').mockResolvedValue(soldOut);
  const write = vi
    .spyOn(api, 'setBasketItem')
    .mockResolvedValueOnce({ ...empty, unavailable: undefined } as unknown as MarketBasket)
    .mockResolvedValueOnce(empty);
  const basket = open();
  await basket.change('oil', (n) => n - 2);
  expect(write).toHaveBeenCalledWith('oil', 0, 7);
  expect(basket.snapshot().failure?.during).toBe('change');
  expect(quantityOf(basket.snapshot().basket, 'oil')).toBe(2);

  basket.snapshot().failure!.retry();
  await basket.load();
  expect(write.mock.calls).toEqual([
    ['oil', 0, 7],
    ['oil', 0, 7],
  ]);
  expect(basket.snapshot().failure).toBeUndefined();
  expect(basket.snapshot().basket).toEqual(empty);
  expect(quantityOf(basket.snapshot().basket, 'oil')).toBe(0);
});

it('recovers the same guest merge in memory after a failed storage write and lost reply', async () => {
  const setItem = vi.fn(() => {
    throw new Error('Storage full');
  });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem, removeItem: vi.fn() });
  const { api, open, onMerged } = setup();
  const guest = [{ marketOfferId: 'oil', quantity: 2 }];
  const merge = vi
    .spyOn(api, 'mergeBasket')
    .mockRejectedValueOnce(new TypeError('Offline'))
    .mockResolvedValueOnce({
      basket: empty,
      skipped: [{ marketOfferId: 'oil', reason: 'basket_full' }],
    });
  const first = open(guest);
  await first.load();
  expect(setItem).toHaveBeenCalled();
  expect(first.snapshot().failure?.during).toBe('read');
  expect(onMerged).not.toHaveBeenCalled();

  const reopened = open();
  await reopened.load();
  expect(merge).toHaveBeenCalledTimes(2);
  expect(merge.mock.calls[1]).toEqual([merge.mock.calls[0]![0], guest]);
  expect(onMerged).toHaveBeenCalledExactlyOnceWith(['oil']);
  expect(reopened.snapshot()).toMatchObject({
    basket: empty,
    merging: false,
    skipped: [{ marketOfferId: 'oil', reason: 'basket_full' }],
  });
  await expect(marketRequests.merge.get('client')).resolves.toBeUndefined();
});
