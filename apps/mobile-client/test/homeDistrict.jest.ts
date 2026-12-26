import { beforeEach, expect, it, jest } from '@jest/globals';
import * as location from 'expo-location';
import { clientLocation } from '../src/clientLocation.native';
import { homeDistrict } from '../src/screens/home/homeDistrict.native';
import { homeDistrict as webDistrict } from '../src/screens/home/homeDistrict';

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  reverseGeocodeAsync: jest.fn(),
}));

const place = { latitude: 52.23, longitude: 21.01 };
beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(location.getForegroundPermissionsAsync).mockResolvedValue({
    status: 'granted',
    granted: true,
    expires: 'never',
    canAskAgain: true,
  } as location.LocationPermissionResponse);
  jest.mocked(location.getCurrentPositionAsync).mockResolvedValue({
    coords: place,
  } as location.LocationObject);
});

it.each([
  ['Śródmieście', 'Warszawa', 'Warszawa, Śródmieście'],
  [null, 'Warszawa', 'Warszawa'],
  [' Warszawa ', 'Warszawa', 'Warszawa'],
  ['  ', ' ', null],
  [null, null, null],
])(
  'combines district %s with city %s with existing permission',
  async (district, city, expected) => {
    jest
      .mocked(location.reverseGeocodeAsync)
      .mockResolvedValue([{ district, city } as location.LocationGeocodedAddress]);
    await expect(homeDistrict(await clientLocation(false))).resolves.toBe(expected);
    expect(location.reverseGeocodeAsync).toHaveBeenCalledWith(place);
    expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  },
);

it('skips coordinates and address lookup without permission', async () => {
  jest.mocked(location.getForegroundPermissionsAsync).mockResolvedValue({
    status: 'denied',
    granted: false,
    expires: 'never',
    canAskAgain: false,
  } as location.LocationPermissionResponse);
  await expect(homeDistrict(await clientLocation(false))).resolves.toBeNull();
  expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(location.getCurrentPositionAsync).not.toHaveBeenCalled();
  expect(location.reverseGeocodeAsync).not.toHaveBeenCalled();
});

it('falls back when positioning fails', async () => {
  jest.mocked(location.getCurrentPositionAsync).mockRejectedValue(new Error('Unavailable'));
  await expect(homeDistrict(await clientLocation(false))).resolves.toBeNull();
  expect(location.reverseGeocodeAsync).not.toHaveBeenCalled();
});

it('falls back when reverse geocoding fails or yields no address', async () => {
  jest
    .mocked(location.reverseGeocodeAsync)
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce([]);
  await expect(homeDistrict(place)).resolves.toBeNull();
  await expect(homeDistrict(place)).resolves.toBeNull();
});

it('uses the location label on the web with or without coordinates', async () => {
  await expect(webDistrict(place)).resolves.toBeNull();
  await expect(webDistrict(null)).resolves.toBeNull();
});
