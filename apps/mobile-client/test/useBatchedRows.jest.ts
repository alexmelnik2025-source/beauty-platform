import { expect, it, jest } from '@jest/globals';
import { useBatchedRows } from '../src/screens/useBatchedRows';

let mockLimit: number | undefined;
let mockCleanup: (() => void) | undefined;
jest.mock('react', () => ({
  useState: (initial: number) => [
    mockLimit ?? initial,
    (value: number) => {
      mockLimit = value;
    },
  ],
  useEffect: (effect: () => (() => void) | undefined) => {
    mockCleanup?.();
    mockCleanup = effect();
  },
}));

it('appends one batch per frame in order and resets after a short result', () => {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  const previous = globalThis.requestAnimationFrame;
  const cancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    frames.set(++id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (key) => {
    if (key != null) frames.delete(key);
  };
  try {
    const rows = Array.from({ length: 1003 }, (_, i) => 1003 - i);
    let shown = useBatchedRows(rows);
    expect(shown).toEqual(rows.slice(0, 20));
    for (let limit = 40; limit <= 1020; limit += 20) {
      expect(frames.size).toBe(1);
      const frame = frames.get(id)!;
      frames.delete(id);
      frame(0);
      shown = useBatchedRows(rows);
      expect(shown).toEqual(rows.slice(0, limit));
    }
    expect(frames.size).toBe(0);
    expect(useBatchedRows([7])).toEqual([7]);
    expect(useBatchedRows(rows)).toEqual(rows.slice(0, 20));
    expect(frames.size).toBe(1);
    mockCleanup?.();
    expect(frames.size).toBe(0);
  } finally {
    globalThis.requestAnimationFrame = previous;
    globalThis.cancelAnimationFrame = cancel;
  }
});
