import { afterEach, expect, it, vi } from 'vitest';
import { atVisitStart } from '../src/screens/VisitScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('expo-image-picker', () => ({}));
vi.mock('../src/screens/InvibWork', () => ({ VisitInvib: () => null }));
vi.mock('../src/screens/FinishVisit', () => ({ FinishVisit: () => null }));
vi.mock('expo-secure-store', () => ({}));
afterEach(() => vi.useRealTimers());

it('refreshes once at the start even for a visit over a month away', () => {
  vi.useFakeTimers();
  const refresh = vi.fn();
  const delay = 31 * 86400000;
  atVisitStart(Date.now() + delay, refresh);
  vi.advanceTimersByTime(delay - 1);
  expect(refresh).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60000);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('cancels the refresh when leaving or changing the visit', () => {
  vi.useFakeTimers();
  const refresh = vi.fn();
  const cancel = atVisitStart(Date.now() + 1000, refresh);
  cancel();
  vi.advanceTimersByTime(2000);
  expect(refresh).not.toHaveBeenCalled();
});
