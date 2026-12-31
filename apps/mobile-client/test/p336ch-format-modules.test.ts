import { expect, it, vi } from 'vitest';
import { ClientApi, type VisitProducts } from '../src/api';
import {
  formatDay,
  formatKm,
  formatPercent,
  formatPrice,
  ratingText,
  salonAddress,
} from '../src/format';
import { pluralForm } from '../src/plural';
import { visitRows } from '../src/screens/visitRows';
import { quantityChange, visitRows as productRows } from '../src/visitQuantity';
import { saveSummaryPreference } from '../src/visitSummaryPreference';

const counts = [0, 1, 2, 5, 11, 12, 14, 21, 22, 1.5];
it.each([
  ['pl', 'many one few many many many many many few other', '1,5'],
  ['en', 'other one other other other other other other other other', '1.5'],
  ['uk', 'many one few many many many many one few other', '1,5'],
  ['ru', 'many one few many many many many one few other', '1,5'],
] as const)('formats counts, distances and hundredths in %s', (locale, forms, km) => {
  expect(counts.map((n) => pluralForm(locale, n)).join(' ')).toBe(forms);
  expect(formatKm(1.5, locale)).toBe(km);
  expect(formatPrice(105, 'PLN', locale).replace(/\s/g, ' ')).toBe('1,05 zł');
  expect(formatPrice(150, 'EUR', locale)).toContain(km + '0');
  expect(formatPrice(0, '', locale)).toBe('—');
  expect(formatDay('', locale)).toBe('—');
  expect(formatPercent(0, locale).replace(/\s/g, '')).toBe('0%');
});

it('keeps only populated address fields from a partial response', () => {
  const salon = { city: ' Warszawa ' } as Parameters<typeof salonAddress>[0];
  expect(salonAddress(salon)).toBe('Warszawa');
  expect(salonAddress({ ...salon, city: ' ' })).toBe('');
});

it('omits incomplete ratings even when the salon has reviews', () => {
  const text = '★ {rating} · {n}';
  for (const partial of [{ reviewCount: 2 }, { rating: 4.5 }, { rating: NaN, reviewCount: 1 }]) {
    expect(ratingText(partial as Parameters<typeof ratingText>[0], text, 'uk')).toBeNull();
  }
  expect(ratingText({ rating: 4.5, reviewCount: 21 }, text, 'uk')).toBe('★ 4,5 · 21');
});

it('marks only consecutive day boundaries as the visible page grows', () => {
  const visits = ['2026-12-31', '2026-12-31', '2027-01-01', '2026-12-31'].map((date) => ({ date }));
  expect(visitRows([], 21)).toEqual([]);
  for (const limit of [0, 1, 2, 5, 21]) {
    const rows = visitRows(visits, limit);
    expect(rows.map((row) => row.startsDay)).toEqual([true, false, true, true].slice(0, limit));
    expect(rows.map((row) => row.visit)).toEqual(visits.slice(0, limit));
  }
});

const client = () => new ClientApi('', { get: async () => null, set: async () => {} });
const row = {
  id: 'a',
  productId: 'oil',
  name: 'Oil',
  quantity: 1,
  unitPriceGrosze: 105,
  totalGrosze: 105,
  status: 'reserved',
  photoId: null,
  createdAt: '',
} as const;
const before: VisitProducts = {
  reservations: [row],
  totalGrosze: 105,
  currency: 'PLN',
  canChange: true,
  available: [
    { id: 'oil', name: 'Oil', brand: null, photoId: null, available: true, priceGrosze: 105 },
  ],
};

it('shares an in-flight retry and groups the returned units without changing the original', async () => {
  const api = client();
  const change = quantityChange(before, 'oil', 1);
  const request = Promise.withResolvers<VisitProducts>();
  const reserve = vi
    .spyOn(api, 'reserveProduct')
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(request.promise);
  await expect(change.run(api, 'visit', before)).rejects.toThrow('offline');
  const first = change.run(api, 'visit', before);
  const second = change.run(api, 'visit', before);
  const after = { ...before, totalGrosze: 210, reservations: [row, { ...row, id: 'b' }] };
  request.resolve(after);
  expect(await Promise.all([first, second])).toEqual([after, after]);
  expect(reserve).toHaveBeenCalledTimes(2);
  expect(productRows(after.reservations)).toMatchObject([
    { ids: ['a', 'b'], quantity: 2, totalGrosze: 210 },
  ]);
  expect(row.quantity).toBe(1);
  expect(productRows([])).toEqual([]);
});

it('rolls back a mismatched preference, then ignores an older failure after a successful retry', async () => {
  const api = client();
  const update = vi.fn();
  const late = Promise.withResolvers<never>();
  const person = { id: 'one', email: 'a@example.com', locale: 'pl' as const };
  vi.spyOn(api, 'setReceiveVisitSummary')
    .mockResolvedValueOnce({ ...person, receiveVisitSummary: true })
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ ...person, receiveVisitSummary: false });
  await expect(saveSummaryPreference(api, true, false, update)).rejects.toThrow();
  const pending = saveSummaryPreference(api, true, false, update);
  await saveSummaryPreference(api, true, false, update);
  late.reject(new Error('offline'));
  await expect(pending).rejects.toThrow('offline');
  expect(update.mock.calls).toEqual([[false], [true], [false], [false]]);
});
