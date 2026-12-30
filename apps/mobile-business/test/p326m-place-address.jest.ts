import { beforeEach, expect, it, jest } from '@jest/globals';
import * as location from 'expo-location';
import { Platform } from 'react-native';
import { findsPlaces, placeByAddress as browserPlace } from '../src/placeByAddress';
import { placeByAddress } from '../src/placeByAddress.native';
import { addressQueries } from '../src/placeQueries';

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
jest.mock('expo-location', () => ({
  geocodeAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
}));

const address = { addressLine: 'Długa 57/U1', city: 'Warszawa', postalCode: '' };
const geocode = jest.mocked(location.geocodeAsync);
const permission = jest.mocked(location.requestForegroundPermissionsAsync);

beforeEach(() => {
  jest.resetAllMocks();
  Platform.OS = 'ios';
});

it.each([{ addressLine: '' }, { addressLine: ' \t ' }, { city: '  ' }])(
  'skips Android permissions for incomplete addresses %o',
  async (fields) => {
    Platform.OS = 'android';
    permission.mockResolvedValue({ granted: true } as location.LocationPermissionResponse);
    const incomplete = { ...address, ...fields };
    expect(addressQueries(incomplete)).toEqual([]);
    await expect(placeByAddress(incomplete)).resolves.toBeNull();
    expect(permission).not.toHaveBeenCalled();
    expect(geocode).not.toHaveBeenCalled();
  },
);

it('preserves a long street and stops after the house if neither query matches', async () => {
  const house = 'Długa '.repeat(100) + '57A';
  const long = { ...address, addressLine: '  ' + house + '/U1  ' };
  geocode.mockResolvedValue([]);
  await expect(placeByAddress(long)).resolves.toBeNull();
  expect(geocode.mock.calls).toEqual([[house + '/U1, Warszawa'], [house + ', Warszawa']]);
});

it.each([0, 1])('propagates a network failure after %i misses without retrying', async (misses) => {
  if (misses) geocode.mockResolvedValueOnce([]);
  const error = new Error('offline');
  geocode.mockRejectedValue(error);
  await expect(placeByAddress(address)).rejects.toBe(error);
  expect(geocode).toHaveBeenCalledTimes(misses + 1);
});

it('keeps browser lookup disabled even for a complete address', async () => {
  expect(findsPlaces).toBe(false);
  await expect(browserPlace(address)).resolves.toBeNull();
  expect(geocode).not.toHaveBeenCalled();
  expect(permission).not.toHaveBeenCalled();
});
