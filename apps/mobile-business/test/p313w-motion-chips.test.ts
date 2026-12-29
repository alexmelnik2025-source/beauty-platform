import { expect, it, vi } from 'vitest';
import { chipStyles } from '../src/screens/chipStyles';
import { useReducedMotion } from '../src/useReducedMotion';

const { media, effect, state } = vi.hoisted(() => ({
  media: Object.assign(new EventTarget(), { matches: false }),
  effect: vi.fn(),
  state: vi.fn(),
}));

vi.mock('react', () => ({ useEffect: effect, useState: state }));
vi.mock('react-native', async () => {
  vi.stubGlobal('window', { document: { createElement: vi.fn() }, matchMedia: () => media });
  try {
    const { default: AccessibilityInfo } = await vi.importActual<{ default: unknown }>(
      'react-native-web/dist/cjs/exports/AccessibilityInfo/index.js',
    );
    return { AccessibilityInfo, StyleSheet: { create: Object } };
  } finally {
    vi.unstubAllGlobals();
  }
});

function mount() {
  const update = vi.fn();
  state.mockReturnValue([true, update]);
  useReducedMotion();
  const cleanup = effect.mock.calls.at(-1)![0]();
  return { update, cleanup };
}

it('keeps the remaining web subscriber in sync when the first one unmounts', async () => {
  const first = mount();
  const second = mount();
  await Promise.resolve();
  first.cleanup();
  media.dispatchEvent(Object.assign(new Event('change'), { matches: true }));
  second.cleanup();
  media.dispatchEvent(Object.assign(new Event('change'), { matches: false }));
  expect(second.update.mock.calls).toEqual([[false], [true]]);
  expect(first.update.mock.calls).toEqual([[false]]);
});

it('keeps even short chip targets at least 44 by 44 and allows wrapping', () => {
  expect(chipStyles.button).toMatchObject({ minWidth: 44, minHeight: 44, maxWidth: '100%' });
  expect(chipStyles.button).not.toHaveProperty('height');
  expect(chipStyles.label.maxWidth).toBe('100%');
});
