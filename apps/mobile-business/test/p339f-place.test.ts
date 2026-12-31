import { expect, it } from 'vitest';
import { addressQueries, type SalonAddress } from '../src/placeQueries';
import { findsPlaces, placeByAddress } from '../src/placeByAddress';

it.each([
  null,
  undefined,
  {},
  { city: 'Łódź' },
  { addressLine: '  ŁÓDŹ ', city: 'Łódź', postalCode: '90-001' },
])('avoids a city-only pin for %j', async (value) => {
  const address = value as SalonAddress;
  expect(addressQueries(address)).toEqual([]);
  expect(findsPlaces).toBe(false);
  await expect(placeByAddress(address)).resolves.toBeNull();
});

it('keeps a village with a house number and no postal code', async () => {
  const address = { addressLine: ' Lipki 7/3 ', city: 'Lipki', postalCode: '' };
  expect(addressQueries(address)).toEqual(['Lipki 7/3, Lipki', 'Lipki 7, Lipki']);
  await expect(Promise.all([placeByAddress(address), placeByAddress(address)])).resolves.toEqual([
    null,
    null,
  ]);
});
