import { expect, it } from 'vitest';
import type { ClientAppointment, VisitProducts } from '../src/api';
import { missingProducts } from '../src/bookedVisit';
import { favoriteSpecialists, recentSpecialists } from '../src/favorite';

function visit(slug: string, id: string, displayName: string) {
  return {
    status: 'completed',
    start: '2026-12-10T10:00:00Z',
    salon: { name: slug, slug },
    staff: { id, displayName },
    service: { name: 'Cut' },
    bookAgain: { slug, staffId: id, serviceId: 'cut' },
  } as ClientAppointment;
}

it('labels both salons for canonically equivalent names without changing the displayed names', () => {
  const past = [visit('north', 'a', 'Józef'), visit('south', 'b', 'JO\u0301ZEF')];
  expect(recentSpecialists(past)).toMatchObject([
    { staffName: 'Józef', showSalon: true, preset: { staffId: 'a' } },
    { staffName: 'JO\u0301ZEF', showSalon: true, preset: { staffId: 'b' } },
  ]);
});

const deleted = visit('south', 'old', 'Anna');
it.each([
  { ...deleted, staff: null, bookAgain: { ...deleted.bookAgain!, staffId: null } },
  visit('south', '', 'Anna'),
  { ...deleted, staff: { id: 'old' } },
])('skips incomplete staff without hiding a bookable namesake (#%#)', (incomplete) => {
  const past = [incomplete as ClientAppointment, visit('north', 'active', 'Anna')];
  expect(recentSpecialists(past)).toMatchObject([
    { showSalon: false, preset: { staffId: 'active' } },
  ]);
  expect(favoriteSpecialists(past)).toMatchObject([{ preset: { staffId: 'active' } }]);
});

it('counts only confirmed pieces when a reservation lacks its quantity', () => {
  const data = {
    reservations: [
      { productId: 'wax', status: 'reserved', quantity: 1 },
      { productId: 'wax', status: 'reserved' },
    ],
  } as VisitProducts;
  expect(missingProducts(['wax', 'wax'], data)).toEqual(new Map([['wax', 1]]));
});
