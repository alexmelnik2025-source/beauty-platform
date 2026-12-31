import { afterEach, expect, it, vi } from 'vitest';
import { useSingleTap } from '../src/screens/profile/useSingleTap';
import { useBatchedRows } from '../src/screens/useBatchedRows';

const setLimit = vi.fn();
let cleanup: (() => void) | undefined;

vi.mock('react', () => ({
  useRef: (current: number) => ({ current }),
  useState: (initial: number) => [initial, setLimit],
  useEffect: (effect: () => (() => void) | undefined) => {
    cleanup = effect();
  },
}));

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  setLimit.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([0, 19, 20, 21])('cancels any outstanding frame on unmount with %i rows', (size) => {
  const request = vi.fn(() => 0);
  const cancel = vi.fn();
  vi.stubGlobal('requestAnimationFrame', request);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const rows = Array.from({ length: size }, (_, i) => i);
  expect(useBatchedRows(rows)).toEqual(rows.slice(0, 20));
  expect(request).toHaveBeenCalledTimes(size > 20 ? 1 : 0);
  expect(cancel).not.toHaveBeenCalled();
  cleanup?.();
  cleanup = undefined;
  if (size > 20) expect(cancel).toHaveBeenCalledWith(0);
  else expect(cancel).not.toHaveBeenCalled();
  expect(setLimit).not.toHaveBeenCalled();
});

it('blocks reentrant taps and measures 350 ms from the last accepted tap', () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const action = vi.fn();
  const tap = useSingleTap(action);
  action.mockImplementationOnce(() => tap());
  tap();
  expect(action).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(349.99);
  tap();
  expect(action).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(350);
  tap();
  expect(action).toHaveBeenCalledTimes(2);
});
