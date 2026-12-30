import { useSyncExternalStore } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useLargeText } from '../src/screens/useLargeText';

vi.mock('react', () => ({ useSyncExternalStore: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function browser(initialPercent: number) {
  let percent = initialPercent;
  let resize!: () => void;
  vi.stubGlobal('innerWidth', 320);
  vi.stubGlobal('document', {
    body: { appendChild: vi.fn() },
    createElement: () => ({ style: {}, appendChild: vi.fn(), remove: vi.fn() }),
  });
  vi.stubGlobal('getComputedStyle', () => ({ fontSize: (16 * percent) / 100 + 'px' }));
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
  return (next: number) => {
    percent = next;
    resize();
  };
}

function openScreen() {
  useLargeText();
  const [subscribe, snapshot] = vi.mocked(useSyncExternalStore).mock.lastCall!;
  const updates: unknown[] = [];
  const close = subscribe(() => updates.push(snapshot()));
  return { updates, close, snapshot };
}

it('delivers live font changes from 100% to 200% and back at 320px', () => {
  const change = browser(100);
  const screen = openScreen();
  try {
    expect(screen.snapshot()).toBe(false);
    for (const [percent, large] of [
      [125, false],
      [149.9, false],
      [150, true],
      [175, true],
      [200, true],
      [149.9, false],
      [100, false],
    ] as const) {
      screen.updates.length = 0;
      const previous = screen.snapshot();
      change(percent);
      expect(screen.snapshot()).toBe(large);
      if (previous !== large) expect(screen.updates).toEqual([large]);
    }
  } finally {
    screen.close();
  }
});

it('remeasures on reopening and leaves the closed screen unsubscribed', () => {
  browser(200);
  const first = openScreen();
  try {
    expect(first.snapshot()).toBe(true);
  } finally {
    first.close();
  }
  first.updates.length = 0;
  const restoreLarge = browser(100);
  const reopened = openScreen();
  try {
    expect(reopened.snapshot()).toBe(false);
    restoreLarge(200);
    expect(reopened.snapshot()).toBe(true);
    expect(first.updates).toEqual([]);
  } finally {
    reopened.close();
  }
});
