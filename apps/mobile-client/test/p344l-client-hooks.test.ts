import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSingleTap } from '../src/screens/profile/useSingleTap';
import { useBatchedRows } from '../src/screens/useBatchedRows';

let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as HTMLElement,
  );
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('keeps the tap guard across action changes but resets it on remount', () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  const first = vi.fn();
  const next = vi.fn();
  let tap: () => void;
  function Button({ action }: { action: () => void }) {
    tap = useSingleTap(action);
    return null;
  }

  act(() => root.render(createElement(Button, { action: first })));
  tap!();
  act(() => root.render(createElement(Button, { action: next })));
  clock.mockReturnValue(200);
  tap!();
  expect(next).not.toHaveBeenCalled();
  clock.mockReturnValue(500);
  tap!();
  expect(first).toHaveBeenCalledTimes(1);
  expect(next).toHaveBeenCalledTimes(1);

  act(() => root.render(createElement(Button, { key: 'new', action: next })));
  tap!();
  expect(next).toHaveBeenCalledTimes(2);
});

it('continues a pending batch with replacement data and stops exactly at 5000 rows', () => {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key));
  function advance() {
    expect(frames.size).toBe(1);
    const [key, callback] = frames.entries().next().value!;
    frames.delete(key);
    act(() => callback(key * 16));
  }

  let visible: number[] = [];
  function List({ rows }: { rows: number[] }) {
    visible = useBatchedRows(rows);
    return null;
  }
  const rows = Array.from({ length: 5000 }, (_, i) => i + 1);
  act(() => root.render(createElement(List, { rows })));
  advance();
  const reversed = [...rows].reverse();
  act(() => root.render(createElement(List, { rows: reversed })));
  expect(visible).toEqual(reversed.slice(0, 40));
  for (let count = 60; count <= 5000; count += 20) {
    advance();
    expect(visible).toHaveLength(count);
  }
  expect(visible).toEqual(reversed);
  expect(frames.size).toBe(0);

  act(() => root.render(createElement(List, { rows: [...reversed, 0] })));
  expect(visible).toHaveLength(5000);
  expect(frames.size).toBe(1);
  act(() => root.render(null));
  expect(frames.size).toBe(0);
});
