import { expect, it, vi } from 'vitest';
import type { ClientApi } from '../src/api';
import { readAddress } from '../src/screens/market/addressRead';
import { invalidShippingFields } from '../src/shippingFields';

it('keeps an empty salon and a long partial address separate when replies arrive in reverse order', async () => {
  const street = 'Aleja '.repeat(60) + '12/5';
  let finishEmpty!: (address: object) => void;
  const empty = new Promise<object>((resolve) => {
    finishEmpty = resolve;
  });
  const salon = vi.fn((slug: string) =>
    slug === 'empty' ? empty : Promise.resolve({ addressLine: ' ' + street + ' ' }),
  );
  const api = { salon } as unknown as ClientApi;
  const first = vi.fn();
  const second = vi.fn();
  const closeFirst = readAddress(api, 'pl', 'empty', first);
  const closeSecond = readAddress(api, 'pl', 'partial', second);
  try {
    await vi.waitFor(() => expect(second.mock.calls).toEqual([[street]]));
    expect(first).not.toHaveBeenCalled();
    finishEmpty({});
    await vi.waitFor(() => expect(first.mock.calls).toEqual([['']]));
    expect(second).toHaveBeenCalledTimes(1);
  } finally {
    closeFirst();
    closeSecond();
  }
});

it('removes only corrected address errors as the recipient completes a partial form', () => {
  const form = {
    name: 'Jan Kowalski',
    phone: '+48600100200',
    email: 'jan@example.com',
    street: '',
    postalCode: '',
    city: '',
    code: '',
  };
  expect(invalidShippingFields(form, false)).toEqual(['street', 'postalCode', 'city']);
  form.postalCode = '00-001';
  form.street = 'Polna '.repeat(500);
  form.city = 'Łódź'.repeat(500);
  expect(invalidShippingFields(form, false)).toEqual(['street', 'city']);
  form.street = 'Polna 12';
  expect(invalidShippingFields(form, false)).toEqual(['city']);
  form.city = 'Warszawa';
  expect(invalidShippingFields(form, false)).toEqual([]);
  expect(invalidShippingFields(form, true)).toEqual(['code']);
});
