import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { locate, type Place } from '../src/location';

type Lookup = NonNullable<Parameters<typeof locate>[0]>['getCurrentPosition'];
const coords = { latitude: 52.23, longitude: 21.01 };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it.each([
  { error: 'permission denied', code: 1 },
  { error: 'provider timeout', code: 3 },
])(
  'cancels the local deadline on $error and gives the retry its full timeout',
  async ({ code }) => {
    const provider = { getCurrentPosition: vi.fn<Lookup>() };
    const first = locate(provider, 1000);
    await vi.advanceTimersByTimeAsync(900);
    provider.getCurrentPosition.mock.calls[0]![1]({ code });
    await expect(first).resolves.toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    const retry = locate(provider, 1000);
    await vi.advanceTimersByTimeAsync(999);
    provider.getCurrentPosition.mock.calls[1]![0]({ coords });
    await expect(retry).resolves.toEqual(coords);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('keeps the original deadline on a late second tap without expiring a longer lookup', async () => {
  const provider = { getCurrentPosition: vi.fn<Lookup>() };
  const short = locate(provider, 1000);
  const long = locate(provider, 3000);
  await vi.advanceTimersByTimeAsync(999);
  const joined = locate(provider, 1000);
  expect(provider.getCurrentPosition).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(await Promise.all([short, joined])).toEqual([null, null]);

  const retry = locate(provider, 1000);
  provider.getCurrentPosition.mock.calls[0]![0]({ coords: { latitude: 1, longitude: 2 } });
  const joinedLong = locate(provider, 3000);
  expect(provider.getCurrentPosition).toHaveBeenCalledTimes(3);
  provider.getCurrentPosition.mock.calls[2]![1]({ code: 1 });
  provider.getCurrentPosition.mock.calls[1]![0]({ coords });
  await expect(retry).resolves.toBeNull();
  expect(await Promise.all([long, joinedLong])).toEqual([coords, coords]);
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  null,
  {},
  { coords: null },
  { coords: { latitude: 0 } },
  { coords: { latitude: '52', longitude: 21 } },
  { coords: { latitude: NaN, longitude: 21 } },
  { coords: { latitude: -90.001, longitude: 21 } },
  { coords: { latitude: 52, longitude: 180.001 } },
])('discards an invalid position %j for both callers and accepts a fresh fix', async (position) => {
  const provider = { getCurrentPosition: vi.fn<Lookup>() };
  const first = locate(provider);
  const joined = locate(provider);
  provider.getCurrentPosition.mock.calls[0]![0](position as { coords: Place });
  expect(await Promise.all([first, joined])).toEqual([null, null]);
  expect(vi.getTimerCount()).toBe(0);

  const retry = locate(provider);
  provider.getCurrentPosition.mock.calls[1]![0]({ coords });
  await expect(retry).resolves.toEqual(coords);
});
