import { expect, it } from 'vitest';
import { pl } from '../src/locales/pl';
import { wishLines } from '../src/wishes';
import { checkRequests } from './support/apiRequests';

const location = '/v1/organizations/org/locations/loc';
checkRequests('business day and menu', 'pl', [
  {
    name: 'loads the selected salon day',
    method: 'GET',
    path: location + '/reports/day-summary?date=2026-12-04',
    call: (api) => api.daySummary('org', 'loc', '2026-12-04'),
  },
  {
    name: 'saves ordered drink IDs and new names in the versioned settings',
    method: 'PATCH',
    path: location,
    body: { version: 7, drinkMenu: [{ name: 'Matcha' }, { id: 'tea', name: 'Earl Grey' }] },
    call: (api) =>
      api.updateLocation('org', 'loc', 7, {
        drinkMenu: [{ name: 'Matcha' }, { id: 'tea', name: 'Earl Grey' }],
      }),
  },
]);
it('shows only the current menu selection when older bookings also have a legacy drink', () => {
  expect(
    wishLines({ mood: null, drink: 'tea', drinkName: 'Earl Grey', note: 'Cytryna' }, pl.visit),
  ).toEqual(['✍️ Cytryna']);
  expect(wishLines({ mood: null, note: null, drink: 'tea' }, pl.visit)).toEqual(['🍵 Herbata']);
});
