import { act, createElement as h, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createDock, DockArea, DockContext, Docked } from '../src/screens/market/dock';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('keeps only the active checkout bar mounted across switches, edits and form removal', async () => {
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
    }) as unknown as Element,
  );
  const dock = createDock();
  const visible = new Map<symbol, string>();
  function Bar({ label }: { label: string }) {
    useLayoutEffect(() => {
      const instance = Symbol();
      visible.set(instance, label);
      return () => {
        visible.delete(instance);
      };
    }, [label]);
    return null;
  }

  const draw = (active: 'pickup' | 'delivery' | 'hidden' | 'removed', count = 1) =>
    act(async () => {
      root.render(
        h(
          DockContext,
          { value: dock },
          active !== 'removed' &&
            h(Docked, { hidden: active !== 'pickup', children: h(Bar, { label: 'pickup' }) }),
          active !== 'removed' &&
            h(Docked, {
              hidden: active !== 'delivery',
              children: h(Bar, { label: 'delivery ' + count }),
            }),
          h(DockArea, { dock }),
        ),
      );
    });

  try {
    await draw('pickup');
    expect(dock.snapshot()).not.toBeNull();
    expect([...visible.values()]).toEqual(['pickup']);
    await draw('delivery');
    expect([...visible.values()]).toEqual(['delivery 1']);
    await draw('delivery', 50);
    expect([...visible.values()]).toEqual(['delivery 50']);
    await draw('pickup');
    expect(dock.snapshot()).not.toBeNull();
    expect([...visible.values()]).toEqual(['pickup']);
    await draw('hidden');
    expect(dock.snapshot()).toBeNull();
    expect(visible.size).toBe(0);
    await draw('delivery');
    await draw('removed');
    expect(dock.snapshot()).toBeNull();
    expect(visible.size).toBe(0);
  } finally {
    await act(async () => root.unmount());
  }
});
