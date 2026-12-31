import { afterEach, expect, it, vi } from 'vitest';
import { clientLocation } from '../src/clientLocation.native';
import { homeDistrict } from '../src/screens/home/homeDistrict.native';

const { request, check, position, lookup } = vi.hoisted(() => ({
  request: vi.fn(),
  check: vi.fn(),
  position: vi.fn(),
  lookup: vi.fn(),
}));
vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: request,
  getForegroundPermissionsAsync: check,
  getCurrentPositionAsync: position,
  reverseGeocodeAsync: lookup,
}));

const place = { latitude: 52, longitude: 21 };
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it('shares a denial, then retries without using incomplete coordinates', async () => {
  request.mockResolvedValueOnce({ granted: false }).mockResolvedValue({ granted: true });
  expect(await Promise.all([clientLocation(true), clientLocation(true)])).toEqual([null, null]);
  expect(request).toHaveBeenCalledTimes(1);
  expect(position).not.toHaveBeenCalled();
  position.mockResolvedValueOnce({ coords: { latitude: 52 } }).mockResolvedValue({ coords: place });
  await expect(homeDistrict(await clientLocation(true))).resolves.toBeNull();
  expect(lookup).not.toHaveBeenCalled();
  await expect(clientLocation(true)).resolves.toEqual(place);
});

it('shares concurrent silent checks but checks permission again after completion', async () => {
  check.mockResolvedValue({ granted: true });
  position.mockResolvedValue({ coords: place });
  expect(await Promise.all([clientLocation(false), clientLocation(false)])).toEqual([place, place]);
  expect(check).toHaveBeenCalledTimes(1);
  check.mockResolvedValue({ granted: false });
  await expect(clientLocation(false)).resolves.toBeNull();
  expect(check).toHaveBeenCalledTimes(2);
  expect(position).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
});

it('expires a stalled address and ignores its result during a retry', async () => {
  vi.useFakeTimers();
  const old = Promise.withResolvers<unknown>();
  const fresh = Promise.withResolvers<unknown>();
  lookup.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
  const result = vi.fn();
  void homeDistrict(place).then(result);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(result).toHaveBeenCalledExactlyOnceWith(null);
  const retry = homeDistrict(place);
  old.resolve([{ city: 'Łódź' }]);
  fresh.resolve([null, { city: ' Warszawa ', district: ' Wola ' }]);
  await expect(retry).resolves.toBe('Warszawa, Wola');
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  [{ city: '-', district: ' Wola ' }, 'Wola'],
  [{ city: ' Warszawa ', district: '—' }, 'Warszawa'],
  [{ city: ' ', district: '-' }, null],
] as const)('skips unusable address components in %j', async (address, expected) => {
  lookup.mockResolvedValue([address]);
  await expect(homeDistrict(place)).resolves.toBe(expected);
});
