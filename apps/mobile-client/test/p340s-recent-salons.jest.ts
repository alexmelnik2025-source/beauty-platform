import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ClientApi, DirectorySalon } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { RecentSalons } from '../src/screens/RecentSalons';
import { useRecentDetails } from '../src/screens/home/useRecentDetails';
import { Button } from '../src/ui';

jest.mock('react-native', () => ({
  View: 'div',
  Text: 'span',
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('../src/ui', () => ({ colors: {}, Button: jest.fn(() => null) }));

const old = { slug: 'old', name: 'Studio' };
const next = { slug: 'next', name: 'Studio' };

afterEach(() => {
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('distinguishes namesakes at 320px and 200% and allows retry after a double tap', () => {
  jest.useFakeTimers();
  const t = DICTIONARIES.pl;
  const onOpen = jest.fn();
  const onClear = jest.fn();
  const html = renderToStaticMarkup(h(RecentSalons, { t, recent: [old, next], onOpen, onClear }));
  expect(html).toContain(`aria-label="${t.catalog.recent}"`);
  expect(html).not.toContain('flex-direction:row');
  const buttons = jest.mocked(Button).mock.calls.map(([props]) => props);
  expect(buttons.map((b) => b.a11yLabel ?? b.label)).toEqual([
    'Studio, old',
    'Studio, next',
    t.catalog.recentClear,
  ]);
  buttons[1]!.onPress();
  buttons[1]!.onPress();
  jest.advanceTimersByTime(350);
  buttons[1]!.onPress();
  expect(onOpen.mock.calls).toEqual([[next], [next]]);
  buttons[2]!.onPress();
  buttons[2]!.onPress();
  expect(onClear).toHaveBeenCalledTimes(1);
});

it.each(['pending', 'completed'])(
  'retries for a new namesake after a %s search',
  async (status) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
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
    const calls: { signal: AbortSignal; finish: (value: unknown) => void }[] = [];
    const api = {
      directory: (_: unknown, { signal }: { signal: AbortSignal }) =>
        new Promise((resolve) => calls.push({ signal, finish: resolve })),
    } as unknown as ClientApi;
    let details!: Map<string, DirectorySalon[]>;
    function History({ recent, ready }: { recent: (typeof old)[]; ready: boolean }) {
      details = useRecentDetails(api, 'pl', ready, recent, [], []);
      return null;
    }
    const show = (recent: (typeof old)[], ready = true) =>
      act(async () => root.render(h(History, { recent, ready })));
    try {
      await show([old]);
      if (status === 'completed') await act(async () => calls[0]!.finish({ items: [old, next] }));
      await show([next]);
      expect(calls).toHaveLength(2);
      expect(details.has(next.name)).toBe(false);
      if (status === 'pending') expect(calls[0]!.signal.aborted).toBe(true);
      await act(async () => calls[1]!.finish({ items: [] }));
      await act(async () => calls[0]!.finish({ items: [old, next] }));
      expect(details.get(next.name)).toEqual([]);
      await show([next, old]);
      await show([old, next]);
      expect(calls).toHaveLength(3);
      await show([old, next], false);
      expect(calls[2]!.signal.aborted).toBe(true);
      await show([old, next]);
      await act(async () => calls[3]!.finish({ items: [null, {}, next] }));
      await act(async () => calls[2]!.finish({ items: [old] }));
      expect(details.get(next.name)).toEqual([next]);
    } finally {
      await act(async () => root.unmount());
    }
  },
);
