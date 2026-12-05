import { expect, it, vi } from 'vitest';
import { subscribeToClock } from '../src/OpenNow';

vi.mock('react-native', () => vi.importActual('react-native-web'));

it('updates subscribers on the minute boundary and stops after the last unsubscribe', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-05T08:59:58Z'));
  const notify = vi.fn();
  const unsubscribe = subscribeToClock(notify);
  try {
    vi.advanceTimersByTime(1999);
    expect(notify).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(notify).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(notify).toHaveBeenCalledTimes(2);
    unsubscribe();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    unsubscribe();
    vi.useRealTimers();
  }
});
