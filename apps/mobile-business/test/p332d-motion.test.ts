import { afterEach, expect, it, vi } from 'vitest';
import { useReducedMotion } from '../src/useReducedMotion';

const { read, subscribe, update } = vi.hoisted(() => ({
  read: vi.fn<() => Promise<boolean>>(),
  subscribe:
    vi.fn<(event: string, handler: (enabled: boolean) => void) => { remove: () => void }>(),
  update: vi.fn(),
}));

let unmount: (() => void) | undefined;
vi.mock('react', () => ({
  useState: (initial: boolean) => [initial, update],
  useEffect: (effect: () => () => void) => {
    unmount = effect();
  },
}));
vi.mock('react-native', () => ({
  AccessibilityInfo: { isReduceMotionEnabled: read, addEventListener: subscribe },
}));

afterEach(() => {
  unmount?.();
  unmount = undefined;
  vi.clearAllMocks();
});

it.each([true, false])('starts motion-safe and applies the device setting %s', async (enabled) => {
  read.mockResolvedValueOnce(enabled);
  expect(useReducedMotion()).toBe(true);
  await Promise.resolve();
  expect(update.mock.calls).toEqual([[enabled]]);
});

it('keeps reduced motion when the system query fails', async () => {
  read.mockRejectedValueOnce(new Error('Unavailable'));
  expect(useReducedMotion()).toBe(true);
  await Promise.resolve();
  expect(update).not.toHaveBeenCalled();
});

it('prefers live changes over a stale initial reading', async () => {
  read.mockResolvedValueOnce(false);
  useReducedMotion();
  expect(subscribe).toHaveBeenCalledWith('reduceMotionChanged', expect.any(Function));
  const change = subscribe.mock.calls[0]![1];
  change(false);
  change(true);
  await Promise.resolve();
  expect(update.mock.calls).toEqual([[false], [true]]);
});

it('removes the subscription and ignores late results after unmount', async () => {
  const remove = vi.fn();
  subscribe.mockReturnValueOnce({ remove });
  read.mockResolvedValueOnce(false);
  useReducedMotion();
  const change = subscribe.mock.calls[0]![1];
  unmount?.();
  unmount = undefined;
  expect(remove).toHaveBeenCalledTimes(1);
  change(false);
  await Promise.resolve();
  expect(update).not.toHaveBeenCalled();
});
