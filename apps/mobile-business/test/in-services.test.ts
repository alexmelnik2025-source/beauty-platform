import { describe, expect, it } from 'vitest';
import { priceList, visibleServiceGroups, type Service } from '../src/services';

const base: Service = {
  id: 'consultation',
  locationId: 'salon',
  name: 'Konsultacja',
  description: null,
  active: true,
  categoryId: null,
  staffIds: [],
  sortOrder: 1,
  version: 1,
  priceGrosze: 0,
  durationMinutes: 20,
  bufferMinutes: 0,
  color: null,
  wishPhotos: false,
  createdAt: '2026-12-03T08:00:00Z',
  updatedAt: '2026-12-03T08:00:00Z',
};
const groups = priceList(
  [
    { ...base, id: 'trim', name: 'Broda', categoryId: 'hair' },
    { ...base, id: 'hidden', name: 'Konsultacja archiwalna', active: false, sortOrder: 0 },
    base,
    { ...base, id: 'peel', name: 'Peeling', sortOrder: 2 },
  ],
  [{ id: 'hair', name: 'Włosy', version: 1, sortOrder: 0 }],
);

describe('filtered service rows', () => {
  it('keeps the original category and service positions for reorder buttons', () => {
    const visible = visibleServiceGroups(groups, '  kONsultacja ', true, []);
    expect(visible).toEqual([
      { group: groups[1], groupIndex: 1, rows: [{ service: base, index: 1 }] },
    ]);
    expect(visible[0]!.rows[0]!.service).toBe(base);
  });

  it('pins pending forms and confirmations outside the filters without duplicating matches', () => {
    const visible = visibleServiceGroups(groups, 'konsultacja', true, [
      'trim',
      'hidden',
      'consultation',
    ]);
    expect(visible.map((g) => g.rows.map((r) => r.service.id))).toEqual([
      ['trim'],
      ['hidden', 'consultation'],
    ]);
    expect(visibleServiceGroups(groups, 'missing', false, [])).toEqual([]);
  });

  it('restores every row in salon order when the filters are cleared', () => {
    expect(
      visibleServiceGroups(groups, '  ', false, []).map((g) => g.rows.map((r) => r.service)),
    ).toEqual(groups.map((g) => g.services));
  });
});
