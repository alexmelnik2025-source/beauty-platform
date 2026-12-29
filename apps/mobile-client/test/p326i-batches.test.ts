import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useBatchedRows } from '../src/screens/useBatchedRows';

let limit: number | undefined;
let cleanup: (() => void) | undefined;
vi.mock('react', () => ({
  useState: (initial: number) => [
    limit ?? initial,
    (next: number) => {
      limit = next;
    },
  ],
  useEffect: (effect: () => (() => void) | undefined) => {
    cleanup?.();
    cleanup = effect();
  },
}));

const frames = new Map<number, FrameRequestCallback>();
beforeEach(() => {
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key));
});

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  limit = undefined;
  frames.clear();
  vi.unstubAllGlobals();
});

function nextFrame() {
  expect(frames.size).toBe(1);
  const [id, callback] = frames.entries().next().value!;
  frames.delete(id);
  callback(0);
}

it('cancels pending work on an empty result and restarts with one batch', () => {
  expect(useBatchedRows([])).toEqual([]);
  expect(frames.size).toBe(0);
  const rows = Array.from({ length: 100_000 }, (_, i) => i);
  useBatchedRows(rows);
  nextFrame();
  expect(useBatchedRows(rows)).toHaveLength(40);
  expect(frames.size).toBe(1);
  expect(useBatchedRows([])).toEqual([]);
  expect(frames.size).toBe(0);
  expect(useBatchedRows(rows)).toEqual(rows.slice(0, 20));
  expect(frames.size).toBe(1);
});

it('delivers every row once in order and stops after the last partial batch', () => {
  const rows = Array.from({ length: 10_003 }, (_, i) => i);
  let shown = useBatchedRows(rows);
  expect(shown).toEqual(rows.slice(0, 20));
  for (let offset = 20; offset < rows.length; offset += 20) {
    nextFrame();
    shown = useBatchedRows(rows);
    expect(shown.slice(offset)).toEqual(rows.slice(offset, offset + 20));
  }
  expect(shown).toEqual(rows);
  expect(frames.size).toBe(0);
});
