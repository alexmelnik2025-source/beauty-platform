import { afterEach, expect, it, jest } from '@jest/globals';
import { useLargeText } from '../src/screens/useLargeText';

jest.mock('react', () => ({
  useSyncExternalStore: (subscribe: unknown, snapshot: unknown, server: unknown) => ({
    subscribe,
    snapshot,
    server,
  }),
}));

function store() {
  return useLargeText() as unknown as {
    subscribe: (notify: () => void) => () => void;
    snapshot: () => boolean;
    server: () => boolean;
  };
}

afterEach(() => {
  for (const key of ['ResizeObserver', 'document', 'getComputedStyle'])
    Reflect.deleteProperty(globalThis, key);
});

it('works without a DOM or ResizeObserver', () => {
  const { subscribe, snapshot, server } = store();
  const notify = jest.fn();
  const unsubscribe = subscribe(notify);
  expect(snapshot()).toBe(false);
  expect(server()).toBe(false);
  unsubscribe();
  expect(notify).not.toHaveBeenCalled();
});

it('shares a sample, updates at 24px and disconnects after the last subscriber', () => {
  let fontSize = '23.9px';
  let resize!: () => void;
  const sample = { style: {}, appendChild: jest.fn(), remove: jest.fn() };
  const appendChild = jest.fn();
  const observe = jest.fn();
  const disconnect = jest.fn();
  Object.assign(globalThis, {
    document: {
      body: { appendChild },
      createElement: (tag: string) => (tag === 'span' ? sample : {}),
    },
    getComputedStyle: () => ({ fontSize }),
    ResizeObserver: class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe = observe;
      disconnect = disconnect;
    },
  });
  const { subscribe, snapshot, server } = store();
  const first = jest.fn(),
    second = jest.fn();
  const removeFirst = subscribe(first);
  const removeSecond = subscribe(second);
  expect(appendChild).toHaveBeenCalledWith(sample);
  expect(observe).toHaveBeenCalledTimes(1);
  expect(observe).toHaveBeenCalledWith(sample);
  expect(snapshot()).toBe(false);
  first.mockClear();
  fontSize = '24px';
  resize();
  expect(snapshot()).toBe(true);
  expect(server()).toBe(false);
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);
  removeFirst();
  expect(disconnect).not.toHaveBeenCalled();
  fontSize = '';
  resize();
  expect(snapshot()).toBe(false);
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(2);
  removeSecond();
  expect(disconnect).toHaveBeenCalledTimes(1);
  expect(sample.remove).toHaveBeenCalledTimes(1);
});
