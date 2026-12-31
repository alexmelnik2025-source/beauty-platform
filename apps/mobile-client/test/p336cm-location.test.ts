import { afterEach, expect, it, vi } from 'vitest';
import { getCurrentPositionAsync, requestForegroundPermissionsAsync } from 'expo-location';
import { clientLocation as web } from '../src/clientLocation';
import { clientLocation as native } from '../src/clientLocation.native';
import type { locate } from '../src/location';

vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  getCurrentPositionAsync: vi.fn(),
  requestForegroundPermissionsAsync: vi.fn(),
  getForegroundPermissionsAsync: vi.fn(),
}));

type Lookup = NonNullable<Parameters<typeof locate>[0]>['getCurrentPosition'];
type Permission = Awaited<ReturnType<typeof requestForegroundPermissionsAsync>>;
type Position = Awaited<ReturnType<typeof getCurrentPositionAsync>>;
const coords = { latitude: 0, longitude: 21 };

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('rejects an overdue browser fix for both taps even before the timer runs', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  const getCurrentPosition = vi.fn<Lookup>();
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } });
  const first = web(true);
  const second = web(true);
  expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  // On resume the position callback can run before the overdue timeout.
  clock.mockReturnValue(10101);
  getCurrentPosition.mock.calls[0]![0]({ coords });
  expect(await Promise.all([first, second])).toEqual([null, null]);

  const retry = web(true);
  clock.mockReturnValue(20100);
  getCurrentPosition.mock.calls[1]![0]({ coords });
  await expect(retry).resolves.toEqual(coords);
});

it('discards a native fix at the deadline and recovers after denial and missing coordinates', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const prompt = vi
    .mocked(requestForegroundPermissionsAsync)
    .mockResolvedValueOnce({ granted: false } as Permission)
    .mockResolvedValue({ granted: true } as Permission);
  const lookup = vi
    .mocked(getCurrentPositionAsync)
    .mockResolvedValueOnce({} as Position)
    .mockImplementationOnce(async () => {
      clock.mockReturnValue(10000);
      return { coords } as Position;
    })
    .mockResolvedValue({ coords } as Position);
  await expect(native(true)).resolves.toBeNull();
  expect(lookup).not.toHaveBeenCalled();
  await expect(native(true)).resolves.toBeNull();
  await expect(Promise.all([native(true), native(true)])).resolves.toEqual([null, null]);
  expect(prompt).toHaveBeenCalledTimes(3);
  expect(lookup).toHaveBeenCalledTimes(2);
  await expect(native(true)).resolves.toEqual(coords);
});
