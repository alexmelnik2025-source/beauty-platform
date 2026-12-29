import { expect, it, vi } from 'vitest';
import { ClientApi, type VisitProducts } from '../src/api';
import { invalidShippingFields } from '../src/shippingFields';
import { moveRows, productIdsForBooking } from '../src/shopTransfer';
import { saveSummaryPreference } from '../src/visitSummaryPreference';

const form = {
  name: 'Anna',
  phone: '600 100 200',
  email: ' Anna+shop@Example.com ',
  street: 'Polna 2',
  postalCode: '00-001',
  city: 'Warszawa',
  code: '000001',
};

it.each(['a..b@example.com', 'anna@-shop.pl', 'anna@example.c'])(
  'flags %s before asking the server for a shipping code',
  (email) => {
    expect(invalidShippingFields({ ...form, email }, false)).toEqual(['email']);
    expect(invalidShippingFields(form, true)).toEqual([]);
  },
);

const row: VisitProducts['reservations'][number] = {
  id: 'one',
  productId: 'oil',
  name: 'Oil',
  quantity: 2,
  status: 'reserved',
  unitPriceGrosze: 100,
  totalGrosze: 200,
  photoId: null,
  createdAt: '2026-12-01T10:00:00Z',
};

it.each([1.5, '2', 11])('skips invalid quantity %s before expanding booking pieces', (quantity) => {
  const rows = [{ ...row, id: 'bad', quantity }, row] as VisitProducts['reservations'];
  expect(productIdsForBooking(moveRows(rows))).toEqual(['oil', 'oil']);
});

it('ignores incomplete rows without losing a valid repeat or a full reservation', () => {
  const rows = [
    null,
    { ...row, id: ' ' },
    { ...row, productId: '' },
    { ...row, productId: undefined },
    { ...row, quantity: 10 },
    row,
  ] as VisitProducts['reservations'];
  expect(productIdsForBooking(moveRows(rows))).toEqual(Array(10).fill('oil'));
});

it('does not undo a newer successful summary save when the first request fails late', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const update = vi.fn();
  const first = Promise.withResolvers<never>();
  vi.spyOn(api, 'setReceiveVisitSummary').mockReturnValueOnce(first.promise).mockResolvedValueOnce({
    id: 'one',
    email: 'a@example.com',
    locale: 'pl',
    receiveVisitSummary: true,
  });
  const pending = saveSummaryPreference(api, false, true, update);
  await saveSummaryPreference(api, false, true, update);
  first.reject(new Error('offline'));
  await expect(pending).rejects.toThrow('offline');
  expect(update).toHaveBeenLastCalledWith(true);
});

it('does not roll back a summary switch after sign-out', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  const update = vi.fn();
  const request = Promise.withResolvers<never>();
  vi.spyOn(api, 'setReceiveVisitSummary').mockReturnValue(request.promise);
  const pending = saveSummaryPreference(api, true, false, update);
  await api.signOut();
  request.reject(new Error('offline'));
  await expect(pending).rejects.toThrow('offline');
  expect(update.mock.calls).toEqual([[false]]);
});
