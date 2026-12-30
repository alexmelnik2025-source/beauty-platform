import { expect, it } from 'vitest';
import type { ClientAppointment, FavoriteSalon } from '../src/api';
import { distinctFavoriteSalons, favoriteSpecialists, recentSpecialists } from '../src/favorite';

const salon = { slug: 'studio', name: 'Studio'.repeat(60) };
const staff = { id: 'a', displayName: 'Anna'.repeat(60) };
const bookAgain = { slug: salon.slug, staffId: staff.id, serviceId: 'cut' };
const visit = {
  status: 'completed',
  start: '2026-01-01T10:00:00Z',
  salon,
  staff,
  service: { name: 'Cut' },
  bookAgain,
};

it.each([null, {}, []])('handles absent or empty lists #%#', (data) => {
  const past = data as ClientAppointment[];
  expect(recentSpecialists(past)).toEqual([]);
  expect(favoriteSpecialists(past)).toEqual([]);
  expect(distinctFavoriteSalons(data as FavoriteSalon[])).toEqual([]);
});

it.each([
  null,
  { ...visit, salon: null },
  { ...visit, service: {} },
  { ...visit, salon: { name: 42 } },
  { ...visit, staff: { ...staff, id: 42 } },
  { ...visit, staff: { ...staff, displayName: [] } },
  { ...visit, start: 'invalid' },
  { ...visit, status: 'confirmed', end: {} },
  { ...visit, bookAgain: { ...bookAgain, slug: ' ' } },
  { ...visit, bookAgain: { ...bookAgain, serviceId: null } },
])('ignores a damaged visit without changing the usable preset or count #%#', (bad) => {
  const past = [bad, visit] as unknown as ClientAppointment[];
  const expected = {
    slug: salon.slug,
    salonName: salon.name,
    staffName: staff.displayName,
    serviceName: 'Cut',
    visits: 1,
    preset: { staffId: 'a', serviceId: 'cut' },
  };
  expect(recentSpecialists(past)).toEqual([{ ...expected, showSalon: false }]);
  expect(favoriteSpecialists(past)).toEqual([expected]);
});

it('keeps the first usable saved salon even after a broken duplicate', () => {
  const first = { ...salon, bookable: false };
  const items = [
    null,
    { slug: 42 },
    { ...salon, slug: ' ' },
    { ...salon, name: ' ' },
    first,
    { ...salon, slug: ' STUDIO ', bookable: true },
  ] as unknown as FavoriteSalon[];
  expect(distinctFavoriteSalons(items)).toEqual([first]);
});
