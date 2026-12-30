import { expect, it, jest } from '@jest/globals';
import { useLargeText } from '../src/screens/useLargeText';
import { useSyncExternalStore } from 'react';
jest.mock('react', () => ({ useSyncExternalStore: jest.fn() }));
it('shares the web measurement, updates at 200% and releases the last subscription', () => {
  useLargeText();
  const [subscribe, snapshot, server] = jest.mocked(useSyncExternalStore).mock.calls[0]!;
  expect(server?.()).toBe(false);
  let size = 16;
  let resize!: () => void;
  const remove = jest.fn();
  const disconnect = jest.fn();
  const appendChild = jest.fn();
  Object.assign(globalThis, {
    document: {
      body: { appendChild },
      createElement: () => ({ style: {}, appendChild: jest.fn(), remove }),
    },
    getComputedStyle: () => ({ fontSize: size + 'px' }),
    ResizeObserver: class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  });
  const first = jest.fn(),
    second = jest.fn();
  const stop = subscribe(first);
  const finish = subscribe(second);
  expect(appendChild).toHaveBeenCalledTimes(1);
  expect(snapshot()).toBe(false);
  size = 32;
  resize();
  expect(snapshot()).toBe(true);
  expect(second).toHaveBeenCalledTimes(1);
  stop();
  expect(disconnect).not.toHaveBeenCalled();
  size = 16;
  resize();
  expect(snapshot()).toBe(false);
  finish();
  expect(disconnect).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenCalledTimes(1);
});
