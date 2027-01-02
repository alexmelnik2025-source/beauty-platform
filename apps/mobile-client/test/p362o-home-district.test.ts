import { afterEach, expect, it, vi } from 'vitest';
import { clientLocation } from '../src/clientLocation.native';
import { homeDistrict as webDistrict } from '../src/screens/home/homeDistrict';
import { homeDistrict } from '../src/screens/home/homeDistrict.native';

const { check, request, position, lookup } = vi.hoisted(() => ({
  check: vi.fn(),
  request: vi.fn(),
  position: vi.fn(),
  lookup: vi.fn(),
}));

vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: check,
  requestForegroundPermissionsAsync: request,
  getCurrentPositionAsync: position,
  reverseGeocodeAsync: lookup,
}));

const place = { latitude: 52.23, longitude: 21.01 };

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.useRealTimers();
});

it('keeps a denied silent check separate from a concurrent permission prompt', async () => {
  const prompt = Promise.withResolvers<{ granted: boolean }>();
  check.mockResolvedValue({ granted: false });
  request.mockReturnValue(prompt.promise);
  position.mockResolvedValue({ coords: place });
  lookup.mockResolvedValue([{ district: 'Wola' }]);

  const silent = clientLocation(false).then(homeDistrict);
  const tapped = clientLocation(true).then(homeDistrict);
  await expect(silent).resolves.toBeNull();
  expect(position).not.toHaveBeenCalled();
  expect(lookup).not.toHaveBeenCalled();

  prompt.resolve({ granted: true });
  await expect(tapped).resolves.toBe('Wola');
  expect(lookup).toHaveBeenCalledExactlyOnceWith(place);
});

it.each([
  { latitude: -90.001, longitude: 21 },
  { latitude: 52, longitude: 180.001 },
  { latitude: NaN, longitude: 21 },
  { latitude: 52, longitude: -Infinity },
])('skips district lookup for invalid GPS coordinates %o', async (coords) => {
  check.mockResolvedValue({ granted: true });
  position.mockResolvedValue({ coords });

  const result = await clientLocation(false);
  expect(position).toHaveBeenCalledOnce();
  expect(result).toBeNull();
  await expect(homeDistrict(result)).resolves.toBeNull();
  await expect(webDistrict(coords)).resolves.toBeNull();
  expect(lookup).not.toHaveBeenCalled();
});

it('rejects an address at the deadline even when its callback beats the timer on resume', async () => {
  vi.useFakeTimers();
  const now = vi.spyOn(performance, 'now').mockReturnValue(100);
  lookup.mockResolvedValue([{ district: 'Wola' }]);

  const expired = homeDistrict(place);
  now.mockReturnValue(30_100);
  await expect(expired).resolves.toBeNull();
  expect(vi.getTimerCount()).toBe(0);

  const timely = homeDistrict(place);
  now.mockReturnValue(60_099);
  await expect(timely).resolves.toBe('Wola');
});

it('preserves the full long district on native without exposing it on the web', async () => {
  const district = 'Osiedle '.repeat(128) + 'Łąki Północne';
  lookup.mockResolvedValue([{ city: ' Łódź ', district: '  ' + district + '  ' }]);

  await expect(homeDistrict(place)).resolves.toBe('Łódź, ' + district);
  await expect(webDistrict(place)).resolves.toBeNull();
  expect(lookup).toHaveBeenCalledExactlyOnceWith(place);
});
