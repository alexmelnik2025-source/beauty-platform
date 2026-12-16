import { expect, it, jest } from '@jest/globals';
import type { ClientAppointment, UsedProducts } from '../src/api';
import { previousProducts } from '../src/bookingProducts';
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
};
const unavailable = { ...product, id: 'oil', available: false };
const chosen = { ...product, id: 'mask', reservedForNext: true };

function mockApi(items: ClientAppointment[], products: UsedProducts['products']) {
  return {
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
  expect(await previousProducts(api, 'salon')).toEqual({ currency: 'PLN', products: [product] });
  expect(api.appointments).toHaveBeenCalledWith('past');
  expect(api.usedProducts.mock.calls).toEqual([['last']]);
});

it('skips products when the customer has no completed visit here', async () => {
  const api = mockApi(
    [visit('elsewhere', 2, 'other'), visit('cancelled', 3, 'salon', 'cancelled')],
    [product],
  );
  expect(await previousProducts(api, 'salon')).toBeNull();
  expect(api.usedProducts).not.toHaveBeenCalled();
});

it('does not fall back to older products or duplicate an existing choice', async () => {
  for (const products of [[], [unavailable], [chosen]]) {
    const api = mockApi([visit('last', 2), visit('earlier', 1)], products);
    expect(await previousProducts(api, 'salon')).toBeNull();
    expect(api.usedProducts.mock.calls).toEqual([['last']]);
  }
});

it.each(LOCALES)('names the product and translates all actions in %s', (locale) => {
  const words = bookingProductsWords[locale];
  expect(fill(words.one, { name: product.name })).toContain(product.name);
  for (const text of Object.values(words)) expect(text.trim()).not.toBe('');
});
