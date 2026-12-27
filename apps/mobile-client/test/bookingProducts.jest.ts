import { expect, it, jest } from '@jest/globals';
import type { ClientAppointment, UsedProducts } from '../src/api';
import {
  changeQuantity,
  changeSelection,
  loadBookingProducts,
  refreshSelection,
  sameBookingContact,
  switchBookingAccount,
} from '../src/bookingProducts';
import { fill, LOCALES } from '../src/i18n';
import { bookingProductsWords } from '../src/screens/bookingProductsWords';

const visit = (id: string, day: number, slug = 'salon', status = 'completed') =>
  ({ id, start: `2026-10-0${day}T08:00:00Z`, salon: { slug }, status }) as ClientAppointment;
const product = {
  id: 'wax',
  name: 'Wax',
  brand: null,
  photoId: null,
  priceGrosze: 4200,
  available: true,
  reservedForNext: false,
  category: null,
  catalogProductId: null,
  description: 'Clay',
};
const unavailable = { ...product, id: 'oil', available: false };
const chosen = { ...product, id: 'mask', reservedForNext: true };

function mockApi(items: ClientAppointment[], products: UsedProducts['products']) {
  return {
    salonProducts: jest.fn(async () => ({
      currency: 'PLN',
      fulfillment: ['pickup_at_salon'] as 'pickup_at_salon'[],
      products: products.length
        ? products.map((p) => ({ ...product, ...p, available: true }))
        : [product],
    })),
    appointments: jest.fn(async () => ({ items })),
    usedProducts: jest.fn(async () => ({
      currency: 'PLN',
      products,
      nextVisit: null,
      rebook: { serviceId: 'cut', staffId: 'anna' },
    })),
  };
}

it('reads only the latest completed visit at the selected salon', async () => {
  const api = mockApi(
    [
      visit('other', 5, 'other'),
      visit('old', 1),
      visit('missed', 4, 'salon', 'no_show'),
      visit('last', 3),
      visit('first', 2),
    ],
    [unavailable, product, chosen],
  );
  expect(await loadBookingProducts(api, 'salon', true)).toEqual({
    currency: 'PLN',
    previous: [product],
    other: [],
  });
  expect(api.appointments).toHaveBeenCalledWith('past');
  expect(api.usedProducts.mock.calls).toEqual([['last']]);
});

it('asks for the catalog of the chosen country, like the other screens of the salon', async () => {
  const api = mockApi([], [product]);
  const { signal } = new AbortController();
  await loadBookingProducts(api, 'salon', false, signal, 'DE');
  await loadBookingProducts(api, 'salon', false, signal);
  expect(api.salonProducts.mock.calls).toEqual([
    ['salon', signal, 'DE'],
    ['salon', signal, undefined],
  ]);
});

it('shows only the catalog when the customer has no completed visit here', async () => {
  const api = mockApi(
    [visit('elsewhere', 2, 'other'), visit('cancelled', 3, 'salon', 'cancelled')],
    [product],
  );
  expect(await loadBookingProducts(api, 'salon', true)).toEqual({
    currency: 'PLN',
    previous: [],
    other: [product],
  });
  expect(api.usedProducts).not.toHaveBeenCalled();
});

it('does not fall back to older products or duplicate an existing choice', async () => {
  for (const products of [[], [unavailable], [chosen]]) {
    const api = mockApi([visit('last', 2), visit('earlier', 1)], products);
    expect(await loadBookingProducts(api, 'salon', true)).toEqual(
      products.length ? null : { currency: 'PLN', previous: [], other: [product] },
    );
    expect(api.usedProducts.mock.calls).toEqual([['last']]);
  }
});

it.each(LOCALES)('shows the separate amount and translates all actions in %s', (locale) => {
  const words = bookingProductsWords[locale];
  expect(fill(words.after, { amount: '42 zł' })).toContain('42 zł');
  for (const text of Object.values(words)) expect(text.trim()).not.toBe('');
});

it('matches normalized contacts and keeps personal history out of other bookings', async () => {
  const saved = { name: 'Anna Nowak', phone: '+48600100200' };
  expect(sameBookingContact(saved, { name: ' anna  NOWAK ', phone: '600 100 200' }, '48')).toBe(
    true,
  );
  expect(sameBookingContact(saved, { ...saved, name: 'Ola' }, '48')).toBe(false);
  expect(sameBookingContact(saved, { ...saved, phone: '600100222' }, '48')).toBe(false);
  const api = mockApi([visit('past', 1)], [product, product]);
  expect(await loadBookingProducts(api, 'salon', false)).toEqual({
    currency: 'PLN',
    previous: [],
    other: [product],
  });
  expect(api.appointments).not.toHaveBeenCalled();
  expect(api.usedProducts).not.toHaveBeenCalled();
});

it('limits each product independently even for repeated taps and removes one unit at a time', () => {
  const last = { ...product, stockQuantity: 1 };
  const oil = { ...product, id: 'oil' };
  const one = changeQuantity([], last, 1);
  expect(one).toEqual(['wax']);
  expect(changeQuantity(one, last, 1)).toEqual(one);
  expect(changeQuantity(one, unavailable, 1)).toEqual(one);
  const three = changeQuantity(changeQuantity(one, oil, 1), oil, 1);
  expect(three).toEqual(['wax', 'oil', 'oil']);
  const two = changeQuantity(three, oil, -1);
  expect(two).toEqual(['wax', 'oil']);
  expect(changeQuantity(two, oil, -1)).toEqual(one);
  expect(changeQuantity(one, last, -1)).toEqual([]);
});

it('hides the card without pickup or available stock, even after a past visit', async () => {
  const api = mockApi([visit('past', 1)], [product]);
  for (const shop of [
    { fulfillment: ['shipping' as const], products: [product] },
    { fulfillment: ['pickup_at_salon' as const], products: [] },
    {
      fulfillment: ['pickup_at_salon' as const],
      products: [unavailable, { ...product, stockQuantity: 0 }],
    },
  ]) {
    expect(
      await loadBookingProducts(
        { ...api, salonProducts: async () => ({ currency: 'PLN', ...shop }) },
        'salon',
        true,
      ),
    ).toBeNull();
  }
  expect(api.appointments).not.toHaveBeenCalled();
});

const oil = { ...product, id: 'oil', name: 'Oil' };
const selected = {
  items: { currency: 'PLN', previous: [product], other: [oil] },
  ids: ['wax', 'oil', 'wax', 'oil'],
  personalIds: ['wax'],
  removed: [],
};

it('keeps the order and quantities when history becomes a regular catalog and drops personal choices on account change', () => {
  const edited = refreshSelection(selected, {
    currency: 'PLN',
    previous: [],
    other: [oil, product],
  });
  expect(edited.ids).toEqual(selected.ids);
  expect(edited.removed).toEqual([]);
  expect(switchBookingAccount(edited).ids).toEqual(['oil', 'oil']);
  const cleared = changeSelection(changeSelection(edited, product, -1), product, -1);
  expect(switchBookingAccount(changeSelection(cleared, product, 1)).ids).toEqual([
    'oil',
    'oil',
    'wax',
  ]);
});

it('limits quantities to updated stock and names the missing units even without pickup', () => {
  const reduced = refreshSelection(selected, {
    ...selected.items,
    other: [{ ...oil, stockQuantity: 1 }],
  });
  expect(reduced.ids).toEqual(['wax', 'oil', 'wax']);
  expect(reduced.removed).toEqual(['Oil × 1']);
  const empty = refreshSelection(reduced, null);
  expect(empty.ids).toEqual([]);
  expect(empty.removed).toEqual(['Wax × 2', 'Oil × 1']);
  expect(refreshSelection(switchBookingAccount(selected), null).removed).toEqual(['Oil × 2']);
});
