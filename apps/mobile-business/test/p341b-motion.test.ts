import { afterEach, expect, it, vi } from 'vitest';
import { useReducedMotion } from '../src/useReducedMotion';

const { read, subscribe, update } = vi.hoisted(() => ({
  read: vi.fn<() => Promise<boolean>>(),
  subscribe:
    vi.fn<(event: string, handler: (enabled: boolean) => void) => { remove: () => void }>(),
  update: vi.fn(),
}));
const cleanups: (() => void)[] = [];
vi.mock('react', () => ({
  useState: (initial: boolean) => [initial, update],
  useEffect: (effect: () => () => void) => cleanups.push(effect()),
}));
vi.mock('react-native', () => ({
  AccessibilityInfo: { isReduceMotionEnabled: read, addEventListener: subscribe },
}));
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  vi.clearAllMocks();
});

it('ignores a queued event from a removed subscription after remount', async () => {
  read.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  useReducedMotion();
  const stale = subscribe.mock.calls[0]![1];
  cleanups.pop()!();
  useReducedMotion();
  stale(false);
  await Promise.resolve();
  expect(update.mock.calls).toEqual([[true]]);
});

it('keeps motion reduced for an incomplete device response', async () => {
  read.mockResolvedValueOnce(undefined as unknown as boolean);
  expect(useReducedMotion()).toBe(true);
  await Promise.resolve();
  expect(update).not.toHaveBeenCalled();
});
