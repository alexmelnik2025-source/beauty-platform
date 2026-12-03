import { describe, expect, it } from 'vitest';
import {
  bookingProblem,
  movedOrder,
  newService,
  newServiceForm,
  priceList,
  serviceChange,
  serviceCopy,
  type Service,
} from '../src/services';

const form = { ...newServiceForm([], []), name: 'Consultation', price: '45,50' };
const source: Service = {
  id: 'consultation',
  locationId: 'salon',
  name: form.name,
  description: null,
  active: true,
  categoryId: null,
  staffIds: [],
  sortOrder: 0,
  version: 1,
  priceGrosze: 4500,
  durationMinutes: 30,
  bufferMinutes: 0,
  color: null,
  wishPhotos: false,
  createdAt: '2026-12-03T08:00:00Z',
  updatedAt: '2026-12-03T08:00:00Z',
};

describe('service values in the create, edit and duplicate forms', () => {
  it.each([
    ['0', '5', 0, 5],
    ['99\u202f999,99', '480', 9_999_999, 480],
    ['100 000,00', '45', 10_000_000, 45],
  ] as const)('sends %s and %s exactly', (price, duration, priceGrosze, durationMinutes) => {
    const input = { ...form, price, duration };
    const values = { priceGrosze, durationMinutes };
    const created = { ...values, categoryId: null, staffIds: [] };
    expect(newService(input)).toMatchObject({ ok: true, service: created });
    expect(serviceCopy(source, input)).toMatchObject({ ok: true, service: created });
    expect(serviceChange(source, input)).toMatchObject({ ok: true, change: values });
  });

  it.each([
    ['price', ''],
    ['price', '100000,01'],
    ['price', '99999999999999999999'],
    ['price', '4 5,50'],
    ['price', '45,5 0'],
    ['duration', ''],
    ['duration', '0'],
    ['duration', '5,5'],
    ['duration', '99999999999999999999'],
  ])('reports %s for %j', (problem, value) => {
    const input = { ...form, [problem]: value };
    for (const result of [
      newService(input),
      serviceCopy(source, input),
      serviceChange(source, input),
    ]) {
      expect(result).toEqual({ ok: false, problem });
    }
  });
});

it('keeps unsorted and unstaffed services when moving a row in the uncategorized group', () => {
  const category = { id: 'hair', name: 'Hair', sortOrder: 0, version: 1 };
  const services = [
    { ...source, id: 'older', categoryId: 'removed', sortOrder: 1 },
    { ...source, id: 'newer', sortOrder: 1 },
    { ...source, id: 'cut', categoryId: 'hair' },
    source,
  ];
  const groups = priceList(services, [category]);
  expect(groups.map((g) => [g.id, g.services.map((s) => s.id)])).toEqual([
    ['hair', ['cut']],
    [null, ['consultation', 'older', 'newer']],
  ]);
  expect(bookingProblem(source)).toBe('nobody');
  expect(movedOrder(groups, 'consultation', -1)).toBeNull();
  expect(movedOrder(groups, 'older', 1)).toEqual(['cut', 'consultation', 'newer', 'older']);
  expect(services.map((s) => s.id)).toEqual(['older', 'newer', 'cut', 'consultation']);
});
