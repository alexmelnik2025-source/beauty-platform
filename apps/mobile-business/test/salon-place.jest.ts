import { beforeEach, expect, it, jest } from '@jest/globals';
import * as location from 'expo-location';
import { Platform } from 'react-native';
import { placeByAddress } from '../src/placeByAddress.native';
import { addressQueries } from '../src/placeQueries';

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
jest.mock('expo-location', () => ({
  geocodeAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
}));

const salon = {
  addressLine: 'ul. Długa 57/U1',
  city: 'Warszawa',
  postalCode: '02-232',
  country: 'PL',
};
const geocode = jest.mocked(location.geocodeAsync);
const permission = jest.mocked(location.requestForegroundPermissionsAsync);
beforeEach(() => {
  jest.resetAllMocks();
  Platform.OS = 'ios';
});

it('asks for the whole address, then for the house without the flat', () => {
  expect(addressQueries(salon)).toEqual([
    'ul. Długa 57/U1, 02-232 Warszawa, PL',
    'ul. Długa 57, 02-232 Warszawa, PL',
  ]);
  const second = (addressLine: string) => addressQueries({ ...salon, addressLine })[1];
  expect(second('ul. Długa 57 lok. U1')).toBe('ul. Długa 57, 02-232 Warszawa, PL');
  expect(second('ul. Długa 57A m. 4')).toBe('ul. Długa 57A, 02-232 Warszawa, PL');
  // One plain house: one question.
  expect(second('ul. Długa 57')).toBeUndefined();
  expect(second('ul. Młynarska 7')).toBeUndefined();
});

it('never guesses from the city alone', async () => {
  expect(addressQueries({ ...salon, addressLine: ' ' })).toEqual([]);
  expect(addressQueries({ ...salon, city: '' })).toEqual([]);
  await expect(placeByAddress({ ...salon, addressLine: '' })).resolves.toBeNull();
  expect(geocode).not.toHaveBeenCalled();
});

it('takes the first place the phone knows, without any permission on an iPhone', async () => {
  geocode.mockResolvedValueOnce([]);
  geocode.mockResolvedValueOnce([{ latitude: 52.12345678, longitude: 20.98765432 }]);
  await expect(placeByAddress(salon)).resolves.toEqual({
    latitude: 52.123457,
    longitude: 20.987654,
  });
  expect(geocode).toHaveBeenCalledTimes(2);
  expect(permission).not.toHaveBeenCalled();
});

it('says nothing was found, and lets a failure through', async () => {
  geocode.mockResolvedValue([]);
  await expect(placeByAddress(salon)).resolves.toBeNull();
  geocode.mockRejectedValue(new Error('offline'));
  await expect(placeByAddress(salon)).rejects.toThrow('offline');
});

it('does not search on Android without the permission', async () => {
  Platform.OS = 'android';
  permission.mockResolvedValue({ granted: false } as location.LocationPermissionResponse);
  await expect(placeByAddress(salon)).resolves.toBeNull();
  expect(geocode).not.toHaveBeenCalled();
});
