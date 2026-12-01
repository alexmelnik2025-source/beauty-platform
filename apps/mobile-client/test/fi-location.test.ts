import { afterEach, expect, it, vi } from 'vitest';
import { locate, type Place } from '../src/location';

afterEach(() => vi.useRealTimers());

it.each(['refusal', 'timeout'])(
  'shares a pending lookup and allows a fresh attempt after %s',
  async (outcome) => {
    vi.useFakeTimers();
    type Lookup = NonNullable<Parameters<typeof locate>[0]>['getCurrentPosition'];
    const getCurrentPosition = vi.fn<Lookup>();
    const provider = { getCurrentPosition };
    const first = locate(provider);
    const second = locate(provider);
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    const [lateGrant, refuse] = getCurrentPosition.mock.calls[0]!;
    if (outcome === 'refusal') refuse({ code: 1 });
    else await vi.advanceTimersByTimeAsync(10_000);
    expect(await Promise.all([first, second])).toEqual([null, null]);

    const retry = locate(provider);
    lateGrant({ coords: { latitude: 1, longitude: 1 } });
    const joined = locate(provider);
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
    const coords: Place = { latitude: 0, longitude: 0 };
    getCurrentPosition.mock.calls[1]![0]({ coords });
    expect(await Promise.all([retry, joined])).toEqual([coords, coords]);
    expect(vi.getTimerCount()).toBe(0);
  },
);
