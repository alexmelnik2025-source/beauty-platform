import { expect, it } from '@jest/globals';
import { splitVisits, type ClientVisit } from '../src/clients';
import { priceList, visibleServiceGroups, type Service } from '../src/services';

it('keeps category order and original move positions when a late match and an editor remain', () => {
  const categories = Array.from({ length: 15 }, (_, i) => ({
    id: String(i),
    name: 'Group ' + i,
    sortOrder: i,
    version: 1,
  }));
  const services = Array.from({ length: 200 }, (_, i): Service => ({
    id: 's' + i,
    locationId: 'salon',
    name: 'Service ' + i,
    description: null,
    active: i !== 0,
    categoryId: String(Math.floor((i * 15) / 200)),
    staffIds: [],
    sortOrder: i,
    version: 1,
    priceGrosze: 9000,
    durationMinutes: 30,
    bufferMinutes: 0,
    color: null,
    wishPhotos: false,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  }));
  const groups = priceList([...services].reverse(), categories.reverse());
  expect(groups.flatMap((g) => g.services)).toEqual(services);
  const visible = visibleServiceGroups(groups, 'SERVICE 199', true, ['s0']);
  expect(visible.map((g) => g.groupIndex)).toEqual([0, 14]);
  expect(visible.flatMap((g) => g.rows)).toEqual([
    { service: services[0], index: 0 },
    { service: services[199], index: 12 },
  ]);
});

it('keeps the oldest visit last across page boundaries without reordering the source', () => {
  const visits = Array.from({ length: 300 }, (_, i): ClientVisit => ({
    id: String(i),
    locationId: 'loc',
    start: new Date(Date.UTC(2025, 0, i + 1)).toISOString(),
    status: 'completed',
    serviceName: 'Cut',
    staffName: 'Anna',
  }));
  const { past } = splitVisits(visits, 'loc');
  expect(past.map((v) => v.id)).toEqual(Array.from({ length: 300 }, (_, i) => String(299 - i)));
  expect(visits[0]?.id).toBe('0');
});
