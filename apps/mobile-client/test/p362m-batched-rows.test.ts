import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useBatchedRows } from '../src/screens/useBatchedRows';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('bounds the next expansion after partial and empty results interrupt a long list', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as HTMLElement,
  );

  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key));

  let visible: number[] = [];
  function List({ rows }: { rows: number[] }) {
    visible = useBatchedRows(rows);
    return null;
  }
  function show(rows: number[]) {
    act(() => root.render(createElement(List, { rows })));
    return visible;
  }
  function advance() {
    expect(frames.size).toBe(1);
    const [key, callback] = frames.entries().next().value!;
    frames.delete(key);
    act(() => callback(key * 16));
  }

  try {
    const rows = Array.from({ length: 100_001 }, (_, i) => i);
    show(rows);
    advance();
    advance();
    expect(visible).toEqual(rows.slice(0, 60));
    expect(frames.size).toBe(1);

    const filtered = rows.slice(-21);
    expect(show(filtered)).toEqual(filtered);
    expect(frames.size).toBe(0);

    const replacement = rows.slice(1000);
    expect(show(replacement)).toEqual(replacement.slice(0, 40));
    advance();
    expect(visible).toEqual(replacement.slice(0, 60));
    expect(frames.size).toBe(1);

    expect(show([])).toEqual([]);
    expect(frames.size).toBe(0);
    expect(show(filtered)).toEqual(filtered.slice(0, 20));
    advance();
    expect(visible).toEqual(filtered);
    expect(frames.size).toBe(0);
  } finally {
    act(() => root.unmount());
  }
});
