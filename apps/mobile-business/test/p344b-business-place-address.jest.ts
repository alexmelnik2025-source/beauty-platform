import { beforeEach, expect, it, jest } from '@jest/globals';
import * as location from 'expo-location';
import { Platform } from 'react-native';
import { placeByAddress as browserPlace } from '../src/placeByAddress';
import { placeByAddress } from '../src/placeByAddress.native';
import { addressQueries } from '../src/placeQueries';

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
jest.mock('expo-location', () => ({
  geocodeAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
}));

const salon = { addressLine: 'Świętojańska 8/10', city: 'Gdańsk', postalCode: '80-840' };
const geocode = jest.mocked(location.geocodeAsync);
const permission = jest.mocked(location.requestForegroundPermissionsAsync);

beforeEach(() => {
  jest.resetAllMocks();
  Platform.OS = 'ios';
});

it('ignores a street made of invisible separators even with a city and postal code', async () => {
  Platform.OS = 'android';
  const empty = { ...salon, addressLine: '\u00a0\u200b\u00a0' };
  expect(addressQueries(empty)).toEqual([]);
  await expect(placeByAddress(empty)).resolves.toBeNull();
  await expect(browserPlace(empty)).resolves.toBeNull();
  expect(permission).not.toHaveBeenCalled();
  expect(geocode).not.toHaveBeenCalled();
});

it('propagates an Android permission request failure before contacting maps', async () => {
  Platform.OS = 'android';
  const error = new Error('Permission service unavailable');
  permission.mockRejectedValueOnce(error);
  await expect(placeByAddress(salon)).rejects.toBe(error);
  expect(geocode).not.toHaveBeenCalled();
});

it('keeps the full numeric house range when maps already recognize it', async () => {
  const match = { latitude: 54.351, longitude: 18.655 };
  geocode.mockResolvedValueOnce([match]);
  await expect(placeByAddress(salon)).resolves.toEqual(match);
  expect(geocode.mock.calls).toEqual([['Świętojańska 8/10, 80-840 Gdańsk']]);
});

it('uses the original house and city when a miss arrives after a newer lookup', async () => {
  const first = Promise.withResolvers<location.LocationGeocodedLocation[]>();
  const newer = { latitude: 51.77, longitude: 19.46 };
  const original = { latitude: 54.35, longitude: 18.65 };
  geocode
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce([newer])
    .mockResolvedValueOnce([original]);

  const pending = placeByAddress(salon);
  const updated = { addressLine: 'Łąkowa 4/6', city: 'Łódź', postalCode: '' };
  await expect(placeByAddress(updated)).resolves.toEqual(newer);
  expect(geocode).toHaveBeenCalledTimes(2);

  first.resolve([]);
  await expect(pending).resolves.toEqual(original);
  expect(geocode.mock.calls).toEqual([
    ['Świętojańska 8/10, 80-840 Gdańsk'],
    ['Łąkowa 4/6, Łódź'],
    ['Świętojańska 8, 80-840 Gdańsk'],
  ]);
});
