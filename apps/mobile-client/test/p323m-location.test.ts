import { afterEach, expect, it, vi } from 'vitest';
import { clientLocation } from '../src/clientLocation.native';

const { request, check, position } = vi.hoisted(() => ({
  request: vi.fn(),
  check: vi.fn(),
  position: vi.fn(),
}));
vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: request,
  getForegroundPermissionsAsync: check,
  getCurrentPositionAsync: position,
}));

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it.each([false, undefined, 'false'])(
  'skips GPS without explicit permission (%s)',
  async (granted) => {
    check.mockResolvedValue({ granted });
    position.mockResolvedValue({ coords: { latitude: 52, longitude: 21 } });
    await expect(clientLocation(false)).resolves.toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(position).not.toHaveBeenCalled();
  },
);

it('shares a failed prompt and allows another attempt after GPS errors', async () => {
  request.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue({ granted: true });
  expect(await Promise.all([clientLocation(true), clientLocation(true)])).toEqual([null, null]);
  expect(request).toHaveBeenCalledTimes(1);
  expect(position).not.toHaveBeenCalled();
  const coords = { latitude: 0, longitude: 0 };
  position
    .mockRejectedValueOnce(new Error('GPS off'))
    .mockResolvedValueOnce({ coords: { latitude: 91, longitude: 0 } })
    .mockResolvedValue({ coords });
  await expect(clientLocation(true)).resolves.toBeNull();
  await expect(clientLocation(true)).resolves.toBeNull();
  await expect(clientLocation(true)).resolves.toEqual(coords);
});

it('ignores a late GPS fix while a new lookup is pending', async () => {
  vi.useFakeTimers();
  check.mockResolvedValue({ granted: true });
  const old = Promise.withResolvers<unknown>();
  const fresh = Promise.withResolvers<unknown>();
  position.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
  const first = clientLocation(false);
  await vi.advanceTimersByTimeAsync(10000);
  await expect(first).resolves.toBeNull();
  const retry = clientLocation(false);
  await vi.advanceTimersByTimeAsync(0);
  old.resolve({ coords: { latitude: 1, longitude: 2 } });
  const coords = { latitude: 52, longitude: 21 };
  fresh.resolve({ coords });
  await expect(retry).resolves.toEqual(coords);
  expect(vi.getTimerCount()).toBe(0);
});
