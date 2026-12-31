import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { locate, type Place } from '../src/location';

type Lookup = NonNullable<Parameters<typeof locate>[0]>['getCurrentPosition'];
const coords = { latitude: 52.23, longitude: 21.01 };

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('checks browser access again even while a previous permission prompt is open', async () => {
  const original = { getCurrentPosition: vi.fn<Lookup>() };
  vi.stubGlobal('navigator', { geolocation: original });
  const pending = locate();

  vi.stubGlobal('navigator', {
    get geolocation() {
      throw new Error('Permission denied');
    },
  });
  await expect(locate()).resolves.toBeNull();

  const replacement = { getCurrentPosition: vi.fn<Lookup>() };
  vi.stubGlobal('navigator', { geolocation: replacement });
  const retry = locate();
  original.getCurrentPosition.mock.calls[0]![1]({ code: 1 });
  await expect(pending).resolves.toBeNull();

  const joined = locate();
  expect(replacement.getCurrentPosition).toHaveBeenCalledTimes(1);
  replacement.getCurrentPosition.mock.calls[0]![0]({ coords });
  await expect(Promise.all([retry, joined])).resolves.toEqual([coords, coords]);
  expect(vi.getTimerCount()).toBe(0);
});

it('rejects a fix exactly at the requested deadline before the timer fires', async () => {
  const provider = { getCurrentPosition: vi.fn<Lookup>() };
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  const lookup = locate(provider, 750);
  const [success, , options] = provider.getCurrentPosition.mock.calls[0]!;
  expect(options?.timeout).toBe(750);
  clock.mockReturnValue(850);
  success({ coords });
  await expect(lookup).resolves.toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});

it.each([{}, { latitude: null, longitude: null }])(
  'does not reuse a previous fix when the next coordinates are empty (%j)',
  async (empty: unknown) => {
    const getCurrentPosition = vi.fn<Lookup>();
    const provider = { getCurrentPosition };
    const first = locate(provider);
    getCurrentPosition.mock.calls[0]![0]({ coords });
    await expect(first).resolves.toEqual(coords);

    const next = locate(provider);
    getCurrentPosition.mock.calls[1]![0]({ coords: empty as Place });
    await expect(next).resolves.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  },
);
