import { useSyncExternalStore } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useLargeText } from '../src/screens/useLargeText';
import { useLargeText as nativeLargeText } from '../src/screens/useLargeText.native';

vi.mock('react', () => ({ useSyncExternalStore: vi.fn() }));
vi.mock('react-native', () => ({ useWindowDimensions: () => ({ width: 320, fontScale: 2 }) }));
afterEach(() => {
  vi.unstubAllGlobals();
});

it('recognizes 200% native text on a 320px screen', () => {
  expect(nativeLargeText()).toBe(true);
});

it('ignores a delayed resize from a detached sample after reopening at 200%', () => {
  const callbacks: Array<() => void> = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        callbacks.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
  let fontSize = '16px';
  vi.stubGlobal('document', {
    body: { appendChild: vi.fn() },
    createElement: () => ({ style: {}, fontSize, appendChild: vi.fn(), remove: vi.fn() }),
  });
  vi.stubGlobal('getComputedStyle', (sample: unknown) => sample);
  useLargeText();
  const [subscribe, snapshot] = vi.mocked(useSyncExternalStore).mock.lastCall!;
  const close = subscribe(vi.fn());
  close();
  fontSize = '32px';
  const notify = vi.fn();
  const stop = subscribe(notify);
  try {
    expect(snapshot()).toBe(true);
    notify.mockClear();
    callbacks[0]!();
    expect(snapshot()).toBe(true);
    expect(notify).not.toHaveBeenCalled();
  } finally {
    stop();
  }
});
