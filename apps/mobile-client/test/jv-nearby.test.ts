import { expect, it } from 'vitest';
import { nearestSalons } from '../src/location';

it('filters and ranks the whole nearby page before taking three salons', () => {
  const page = [null, 31, 30, 2, 0, 2, -1].map((distanceKm, id) => ({ id, distanceKm }));
  expect(nearestSalons(page, 3)).toEqual([page[4], page[3], page[5]]);
  expect(page.map((salon) => salon.id)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(nearestSalons([], 3)).toEqual([]);
});
