import { expect, it, vi } from 'vitest';
import type { ServiceCategoryList, StaffList, StaffPrices } from '../src/api';
import {
  PriceListReads,
  categoryChoices,
  copiedRates,
  editServiceForm,
  priceList,
  ratesChange,
  ratesForm,
  serviceChange,
  staffChoices,
  visibleServiceGroups,
  type Service,
} from '../src/services';

const cut = {
  id: 'cut',
  name: 'Strzyżenie',
  categoryId: 'hair',
  active: true,
  sortOrder: 1,
  priceGrosze: 9050,
  durationMinutes: 45,
  bufferMinutes: 15,
  staffIds: ['a', 'b'],
  version: 3,
} as Service;

it('keeps usable services when the catalogue contains null rows or no categories', () => {
  expect(priceList([], [])).toEqual([]);
  expect(
    priceList([null, cut] as unknown as Service[], null as unknown as ServiceCategoryList),
  ).toEqual([{ id: null, name: null, services: [cut] }]);
});

it('keeps unnamed categories after named ties and preserves search and pinned row positions', () => {
  const categories = [
    { id: 'hair', name: 'Włosy', sortOrder: 1 },
    { id: 'other', sortOrder: 1 },
    { id: 'first', name: 'Broda', sortOrder: 1 },
  ] as ServiceCategoryList;
  expect(categoryChoices(categories).map((c) => c.id)).toEqual(['first', 'hair', 'other']);
  const hidden = { ...cut, id: 'hidden', active: false };
  const pinned = { ...hidden, id: 'editing', name: 'Farba', categoryId: 'other' };
  const groups = priceList(
    [hidden, cut, pinned, { ...cut, id: 'beard', name: 'Broda', categoryId: 'first' }],
    categories,
  );
  expect(visibleServiceGroups(groups, '  ŻENIE ', true, ['editing'])).toEqual([
    { group: groups[1], groupIndex: 1, rows: [{ service: cut, index: 1 }] },
    { group: groups[2], groupIndex: 2, rows: [{ service: pinned, index: 0 }] },
  ]);
});

it('orders staff with missing positions last and keeps linked staff without a display name', () => {
  const staff = [
    { id: 'a', active: true, displayName: 'Adam' },
    { id: 'b', active: true, displayName: 'Zenon', sortOrder: 1 },
    { id: 'c', active: false, sortOrder: 1 },
  ] as StaffList;
  expect(staffChoices(staff, ['c']).map((s) => s.id)).toEqual(['b', 'c', 'a']);
});

it('does not show a missing break as literal text or silently save it as zero', () => {
  const partial = { ...cut, bufferMinutes: null } as unknown as Service;
  const form = editServiceForm(partial);
  expect(form.buffer).toBe('');
  expect(serviceChange(partial, { ...form, price: '91' })).toEqual({
    ok: true,
    change: { version: 3, priceGrosze: 9100 },
  });
  expect(serviceChange(cut, { ...form, buffer: '' })).toEqual({
    ok: true,
    change: { version: 3, bufferMinutes: 0 },
  });
});

it('keeps the base price separate from cheaper staff rates, including free and missing rates', () => {
  const rates = {
    prices: [
      { serviceId: 'cut', staffId: 'a', priceGrosze: 8001 },
      { serviceId: 'cut', staffId: 'b', priceGrosze: 0 },
      { serviceId: 'cut', priceGrosze: 1 },
      null,
    ],
  } as unknown as StaffPrices;
  expect(editServiceForm(cut).price).toBe('90,50');
  const form = ratesForm(rates, cut.id);
  expect(form).toEqual({ a: { price: '80,01', duration: '' }, b: { price: '0', duration: '' } });
  expect(ratesChange(rates, cut, form, cut.staffIds)).toEqual({
    ok: true,
    prices: null,
    durations: null,
  });
  expect(copiedRates(rates, cut.id, ['a'])).toEqual({
    prices: [{ staffId: 'a', priceGrosze: 8001 }],
    durations: [],
  });
});

it.each([0, Number.MAX_SAFE_INTEGER])(
  'rejects staff duration %i and accepts the corrected value',
  (durationMinutes) => {
    const rates = { prices: [], durations: [{ staffId: 'a', serviceId: 'cut', durationMinutes }] };
    const form = ratesForm(rates, cut.id);
    expect(ratesChange(rates, cut, form, cut.staffIds)).toEqual({
      ok: false,
      problem: 'staffDuration',
      staffId: 'a',
    });
    const fixed = ratesForm(rates, cut.id, { a: { duration: '480' } });
    expect(ratesChange(rates, cut, fixed, cut.staffIds)).toEqual({
      ok: true,
      prices: null,
      durations: [{ staffId: 'a', durationMinutes: 480 }],
    });
  },
);

it('ignores a superseded response and a late retry after leaving the screen', async () => {
  const reads = new PriceListReads();
  const success = vi.fn(),
    failure = vi.fn(),
    done = vi.fn();
  const load = (read: () => Promise<Service[]>) =>
    reads.load('services', read, vi.fn(), success, failure, done);
  const first = load(async () => [cut]);
  const offline = new Error('offline');
  await load(async () => {
    throw offline;
  });
  await first;
  expect(failure).toHaveBeenCalledWith(offline);
  const retry = load(async () => [cut]);
  reads.clear();
  await retry;
  expect(success).not.toHaveBeenCalled();
  expect(failure).toHaveBeenCalledTimes(1);
  expect(done).toHaveBeenCalledTimes(1);
});
