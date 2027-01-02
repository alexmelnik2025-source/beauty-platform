import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clientLocation } from '../src/clientLocation';
import { locate } from '../src/location';

type Lookup = NonNullable<Parameters<typeof locate>[0]>['getCurrentPosition'];
const place = { latitude: 52.23, longitude: 21.01 };

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('does not join an explicit lookup without a permission API or after revocation', async () => {
  const getCurrentPosition = vi.fn<Lookup>();
  const geolocation = { getCurrentPosition };
  vi.stubGlobal('navigator', { geolocation });
  const explicit = clientLocation(true);
  await expect(clientLocation(false)).resolves.toBeNull();

  const query = vi.fn().mockResolvedValue({ state: 'denied' });
  vi.stubGlobal('navigator', { geolocation, permissions: { query } });
  await expect(clientLocation(false)).resolves.toBeNull();
  expect(query).toHaveBeenCalledWith({ name: 'geolocation' });
  expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  getCurrentPosition.mock.calls[0]![1]({ code: 1 });
  await expect(explicit).resolves.toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});

it('ignores a late permission grant after a silent check times out and a retry is denied', async () => {
  const old = Promise.withResolvers<{ state: string }>();
  const query = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce({ state: 'denied' });
  const getCurrentPosition = vi.fn<Lookup>();
  vi.stubGlobal('navigator', { permissions: { query }, geolocation: { getCurrentPosition } });

  const first = clientLocation(false);
  await vi.advanceTimersByTimeAsync(30_000);
  await expect(first).resolves.toBeNull();
  await expect(clientLocation(false)).resolves.toBeNull();
  old.resolve({ state: 'granted' });
  await vi.advanceTimersByTimeAsync(0);
  expect(query).toHaveBeenCalledTimes(2);
  expect(getCurrentPosition).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it('limits browser cache age and never falls back to the old place after invalid fixes', async () => {
  const getCurrentPosition = vi
    .fn<Lookup>()
    .mockImplementationOnce((ok) => ok({ coords: place }))
    .mockImplementationOnce((ok) => ok({ coords: { ...place, latitude: 90.01 } }))
    .mockImplementationOnce((ok) => ok({ coords: { ...place, longitude: -180.01 } }));
  const geolocation = { getCurrentPosition };
  const query = vi.fn().mockResolvedValue({ state: 'granted' });
  vi.stubGlobal('navigator', { permissions: { query }, geolocation });

  await expect(locate(geolocation)).resolves.toEqual(place);
  await vi.advanceTimersByTimeAsync(300_001);
  await expect(clientLocation(false)).resolves.toBeNull();
  await expect(clientLocation(true)).resolves.toBeNull();
  expect(getCurrentPosition).toHaveBeenCalledTimes(3);
  for (const [, , options] of getCurrentPosition.mock.calls) {
    expect(options?.maximumAge).toBe(300_000);
  }
  expect(vi.getTimerCount()).toBe(0);
});
