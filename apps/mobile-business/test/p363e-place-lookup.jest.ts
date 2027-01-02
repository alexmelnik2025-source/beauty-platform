import { beforeEach, expect, it, jest } from '@jest/globals';
import { geocodeAsync, requestForegroundPermissionsAsync } from 'expo-location';
import { Platform } from 'react-native';
import { placeByAddress as browserPlace } from '../src/placeByAddress';
import { placeByAddress } from '../src/placeByAddress.native';
import { addressQueries } from '../src/placeQueries';

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
jest.mock('expo-location', () => ({
  geocodeAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
}));

const address = { addressLine: 'Polna 8/2', city: 'Poznań', postalCode: '60-001', country: 'PL' };
const geocode = jest.mocked(geocodeAsync);

beforeEach(() => {
  jest.resetAllMocks();
  Platform.OS = 'ios';
});

it('skips an empty address or missing city even with a postal code and country', async () => {
  Platform.OS = 'android';
  for (const addressLine of ['', address.addressLine]) {
    const incomplete = { ...address, addressLine, city: ' \t ' };
    expect(addressQueries(incomplete)).toEqual([]);
    await expect(browserPlace(incomplete)).resolves.toBeNull();
    await expect(placeByAddress(incomplete)).resolves.toBeNull();
  }
  expect(requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(geocode).not.toHaveBeenCalled();
});

it('does not repeat a house-only query when maps return no matches', async () => {
  const house = { ...address, addressLine: 'Polna 8' };
  geocode.mockResolvedValue([]);
  await expect(placeByAddress(house)).resolves.toBeNull();
  expect(geocode.mock.calls).toEqual([['Polna 8, 60-001 Poznań, PL']]);
});

it('propagates a maps timeout on the house query after an empty flat result', async () => {
  const timeout = Object.assign(new Error('Geocoding timed out'), { code: 'ETIMEDOUT' });
  geocode.mockResolvedValueOnce([]).mockRejectedValueOnce(timeout);
  await expect(placeByAddress(address)).rejects.toBe(timeout);
  expect(geocode.mock.calls).toEqual([
    ['Polna 8/2, 60-001 Poznań, PL'],
    ['Polna 8, 60-001 Poznań, PL'],
  ]);
});

it('rejects out-of-range coordinates before rounding and tries the house instead', async () => {
  const match = { latitude: 52.41, longitude: 16.9 };
  geocode
    .mockResolvedValueOnce([
      { latitude: -90.0000001, longitude: 16.9 },
      { latitude: 52.41, longitude: 180.0000001 },
      { latitude: 52.41, longitude: NaN },
    ])
    .mockResolvedValueOnce([match]);
  await expect(placeByAddress(address)).resolves.toEqual(match);
  expect(geocode).toHaveBeenNthCalledWith(2, 'Polna 8, 60-001 Poznań, PL');
});
