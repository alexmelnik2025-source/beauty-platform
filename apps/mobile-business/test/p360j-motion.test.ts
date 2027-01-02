import { expect, it, vi } from 'vitest';
import { useReducedMotion } from '../src/useReducedMotion';

const update = vi.fn();
let cleanup: () => void;
let change: (value: unknown) => void;

vi.mock('react', () => ({
  useState: (initial: boolean) => [initial, update],
  useEffect: (effect: () => () => void) => {
    cleanup = effect();
  },
}));
vi.mock('react-native', () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: (_event: string, handler: typeof change) => {
      change = handler;
      return { remove: vi.fn() };
    },
  },
}));

it('ignores malformed events both during setup and after motion is disabled', async () => {
  useReducedMotion();
  try {
    change(null);
    await Promise.resolve();
    expect(update.mock.calls).toEqual([[false]]);
    change(true);
    change(0);
    change('false');
    expect(update.mock.calls).toEqual([[false], [true]]);
  } finally {
    cleanup();
  }
});
