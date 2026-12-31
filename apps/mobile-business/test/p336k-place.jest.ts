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

const address = { addressLine: 'Długa 10/2', city: 'Łódź', postalCode: '' };
const geocode = jest.mocked(location.geocodeAsync);
const point = { latitude: 0, longitude: -180 };
beforeEach(() => {
  jest.resetAllMocks();
  Platform.OS = 'ios';
});

it('skips empty searches on Android and keeps browser lookup local', async () => {
  Platform.OS = 'android';
  const empty = { ...address, addressLine: ' / . ' };
  expect(addressQueries(empty)).toEqual([]);
  await expect(placeByAddress(empty)).resolves.toBeNull();
  await expect(browserPlace(address)).resolves.toBeNull();
  expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(geocode).not.toHaveBeenCalled();
});

it('uses the first complete result without dropping zero or boundary coordinates', async () => {
  geocode.mockResolvedValueOnce([{ latitude: 12 }, point] as location.LocationGeocodedLocation[]);
  await expect(placeByAddress(address)).resolves.toEqual(point);
  expect(geocode).toHaveBeenCalledTimes(1);
});

it('tries the house after an empty response and rejects impossible pins', async () => {
  geocode.mockResolvedValueOnce([]).mockResolvedValueOnce([
    { latitude: NaN, longitude: 0 },
    { latitude: 91, longitude: 0 },
    { latitude: 0, longitude: -181 },
  ]);
  await expect(placeByAddress(address)).resolves.toBeNull();
  expect(geocode.mock.calls).toEqual([['Długa 10/2, Łódź'], ['Długa 10, Łódź']]);
});

it('keeps a late house lookup separate from a failed search and its retry', async () => {
  let finish!: (places: (typeof point)[]) => void;
  geocode.mockResolvedValueOnce([]).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = placeByAddress(address);
  await Promise.resolve();
  const next = { ...address, addressLine: 'Krótka 5' };
  geocode.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([point]);
  await expect(placeByAddress(next)).rejects.toThrow('offline');
  await expect(placeByAddress(next)).resolves.toEqual(point);
  finish([]);
  await expect(pending).resolves.toBeNull();
});
