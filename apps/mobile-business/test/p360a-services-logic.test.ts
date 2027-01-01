import { expect, it } from 'vitest';
import {
  editServiceForm,
  movedOrder,
  priceList,
  serviceChange,
  serviceMatches,
  visibleServiceGroups,
  type Service,
} from '../src/services';

const categories = [{ id: 'hair', name: 'Włosy', sortOrder: 1, version: 1 }];
const cut: Service = {
  id: 'cut',
  locationId: 'salon',
  name: 'Strzyżenie',
  description: null,
  durationMinutes: 30,
  bufferMinutes: 0,
  priceGrosze: 9000,
  active: true,
  sortOrder: 1,
  categoryId: 'hair',
  color: null,
  wishPhotos: false,
  version: 3,
  createdAt: '2026-01-01T10:00:00Z',
  updatedAt: '2026-01-01T10:00:00Z',
  staffIds: ['anna'],
};

it('leaves no row to display or move when the last edited service disappears on refresh', () => {
  const groups = priceList([], categories);
  expect(groups).toEqual([]);
  expect(visibleServiceGroups(groups, '', false, [cut.id])).toEqual([]);
  expect(movedOrder(groups, cut.id, 1)).toBeNull();
});

it('can reactivate an archived service without clearing its unknown category', () => {
  const archived = { ...cut, id: 'old', active: false, categoryId: 'missing' };
  const groups = priceList([archived, cut], categories);
  expect(visibleServiceGroups(groups, '', true, []).map(({ group }) => group.id)).toEqual(['hair']);
  expect(visibleServiceGroups(groups, '', false, [])[1]).toMatchObject({
    group: { id: null, name: null },
    rows: [{ service: archived }],
  });

  const form = editServiceForm(archived, { active: true });
  expect(form.categoryId).toBe('missing');
  expect(serviceChange(archived, form)).toEqual({
    ok: true,
    change: { version: 3, active: true },
  });
});

it('keeps a zero price when only the zero duration needs correcting', () => {
  const free = { ...cut, priceGrosze: 0, durationMinutes: 0 };
  const form = editServiceForm(free);
  expect(form).toMatchObject({ price: '0', duration: '0' });
  expect(serviceChange(free, form)).toEqual({ ok: false, problem: 'duration' });
  expect(serviceChange(free, { ...form, duration: '5' })).toEqual({
    ok: true,
    change: { version: 3, durationMinutes: 5 },
  });
});

it('requires explicit confirmation of both a free price and deactivation after a lost save', () => {
  const change = { version: cut.version, priceGrosze: 0, active: false };
  const latest = { id: cut.id, version: 4 };
  const missingPrice = { ...latest, active: false } as Service;
  const missingStatus = { ...latest, priceGrosze: 0 } as Service;
  expect(editServiceForm(missingPrice).price).toBe('');
  expect(serviceMatches(missingPrice, change)).toBe(false);
  expect(serviceMatches(missingStatus, change)).toBe(false);
  expect(serviceMatches({ ...missingStatus, active: false }, change)).toBe(true);
});
