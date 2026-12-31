import { expect, it } from 'vitest';
import type { DirectorySalon, PublicLocation } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { directionsUrl, filterSalons, specialtyText } from '../src/salon';
import { reviewFieldError, salonReviewSummary, staffChip, starText } from '../src/salonReviews';

it('searches only supplied fields of incomplete directory entries', () => {
  const salon = { name: 'Łuna', city: 'Łódź', postalCode: null } as unknown as DirectorySalon;
  expect(filterSalons([salon], 'luna lodz')).toEqual([salon]);
  expect(filterSalons([salon], 'null')).toEqual([]);
  expect(filterSalons([salon], 'undefined')).toEqual([]);
});

it('skips missing entries when searching by city', () => {
  const salon = { city: 'Łódź' };
  expect(filterSalons([null, salon] as unknown as DirectorySalon[], 'lodz')).toEqual([salon]);
});

it.each(['ios', 'android'])('omits a blank salon name from the %s destination', (platform) => {
  const url = directionsUrl(
    { name: '  ', addressLine: ' ', postalCode: '', city: 'Łódź' },
    platform,
  );
  const params = new URL(url).searchParams;
  expect(params.get(platform === 'ios' ? 'daddr' : 'destination')).toBe('Łódź');
});

it('avoids a trailing separator for a blank custom specialty', () => {
  const names = DICTIONARIES.en.specialty;
  const trade = 'barber';
  const staff = { specialties: [trade], customSpecialty: '  ' } as PublicLocation['staff'][number];
  expect(specialtyText(staff, names)).toBe(names[trade]);
});

const staff = { staffId: 's', displayName: 'Anna', count: 20 };
const summary = (average: number, count = 20) =>
  salonReviewSummary({ enabled: true, count, average }, DICTIONARIES.pl, 'pl');

it.each([0, 0.99, 5.01, Infinity, NaN])(
  'omits an impossible average %s before rounding',
  (average) => {
    expect(summary(average)).toBeNull();
    expect(staffChip({ ...staff, average }, 'en')).toBe('Anna (20)');
  },
);

it('hides stale averages when no reviews remain', () => {
  expect(summary(4, 0)).toBeNull();
  expect(staffChip({ ...staff, count: 0, average: 4 }, 'en')).toBe('Anna (0)');
});

it.each([
  [1, '1.0'],
  [4.24, '4.2'],
  [4.25, '4.3'],
  [4.95, '5.0'],
  [5, '5.0'],
] as const)('rounds %s to one localized decimal', (average, expected) => {
  expect(summary(average)).toBe(`★ ${expected.replace('.', ',')} · opinie: 20`);
  expect(staffChip({ ...staff, average }, 'en')).toBe(`Anna ★ ${expected} (20)`);
});

it('accepts a rating without a comment but still requires a whole star selection', () => {
  expect(reviewFieldError(5, ' \n ')).toBeUndefined();
  expect(reviewFieldError(0, '')).toBe('rating');
  expect(reviewFieldError(4.5, '')).toBe('rating');
  expect(starText(4.5)).toBe('★★★★★');
});
