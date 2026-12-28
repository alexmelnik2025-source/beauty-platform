import { afterEach, expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { choiceLabel, favoriteLabel } from '../src/screens/clientAccessibility';
import { useLargeText } from '../src/screens/useLargeText';
import { useSingleTap } from '../src/screens/profile/useSingleTap';

vi.mock('react', () => ({
  useSyncExternalStore: (subscribe: unknown, snapshot: unknown) => ({ subscribe, snapshot }),
  useRef: (current: number) => ({ current }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('skips blank booking details and keeps the remaining details in order', () => {
  expect(choiceLabel(' Ola ', '  ', '\t', '90 zł')).toBe('Ola, 90 zł');
  expect(choiceLabel('', '45 min')).toBe('45 min');
});

it.each(LOCALES)('keeps the favorite action without a dangling separator in %s', (locale) => {
  const t = DICTIONARIES[locale];
  expect(favoriteLabel(t, true, '  ')).toBe(t.favorites.remove);
  expect(favoriteLabel(t, false, '')).toBe(t.favorites.add);
});

it('tracks root font changes across the large text threshold', () => {
  let rootSize = 16;
  let resize!: () => void;
  const sample = { style: { cssText: '' }, appendChild: vi.fn(), remove: vi.fn() };
  vi.stubGlobal('document', { body: { appendChild: vi.fn() }, createElement: () => sample });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('getComputedStyle', () => ({
    fontSize: sample.style.cssText.includes('1rem') ? rootSize + 'px' : '16px',
  }));
  const store = useLargeText() as unknown as {
    subscribe: (notify: () => void) => () => void;
    snapshot: () => boolean;
  };
  const unsubscribe = store.subscribe(vi.fn());
  try {
    expect(store.snapshot()).toBe(false);
    rootSize = 24;
    resize();
    expect(store.snapshot()).toBe(true);
    rootSize = 23;
    resize();
    expect(store.snapshot()).toBe(false);
  } finally {
    unsubscribe();
  }
});

it('accepts a retry exactly 350 ms after the first tap', () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const action = vi.fn();
  const tap = useSingleTap(action);
  tap();
  clock.mockReturnValue(349);
  tap();
  expect(action).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(350);
  tap();
  expect(action).toHaveBeenCalledTimes(2);
});
