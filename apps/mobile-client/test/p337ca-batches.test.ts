import { afterEach, expect, it, vi } from 'vitest';
import { useBatchedRows } from '../src/screens/useBatchedRows';

let unmount: (() => void) | undefined;
const setLimit = vi.fn();
vi.mock('react', () => ({
  useState: (initial: number) => [initial, setLimit],
  useEffect: (effect: () => (() => void) | undefined) => {
    unmount = effect();
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setLimit.mockClear();
});

it('cancels only the departing list’s frame when two lists are loading', () => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    setTimeout(() => callback(16), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  const rows = Array.from({ length: 21 }, (_, id) => ({ id }));
  expect(useBatchedRows(rows)).toEqual(rows.slice(0, 20));
  const leaveFirst = unmount;
  expect(useBatchedRows(rows.slice().reverse())[0]).toBe(rows[20]);
  expect(vi.getTimerCount()).toBe(2);
  leaveFirst?.();
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(16);
  expect(setLimit.mock.calls).toEqual([[40]]);
});
