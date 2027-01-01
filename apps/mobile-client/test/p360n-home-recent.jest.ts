import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ClientApi, DirectorySalon } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { parseRecent, rememberViewed, type RecentSalon } from '../src/recent';
import { RecentSalons } from '../src/screens/RecentSalons';
import { HomeCategories } from '../src/screens/home/HomeCategories';
import { useRecentDetails } from '../src/screens/home/useRecentDetails';
import { Button, Pressable } from '../src/ui';

jest.mock('react-native', () => ({
  View: 'div',
  Text: 'span',
  ScrollView: ({ children }: { children: ReactNode }) => children,
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 1 }),
}));
jest.mock('../src/screens/home/HomeIcon', () => ({ HomeIcon: () => null }));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: jest.fn(() => null),
  Pressable: jest.fn(() => null),
}));

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const t = DICTIONARIES.pl;
const active = { slug: 'active', name: 'Studio' };

it('keeps all categories available with empty history and accepts the same search again at 300 ms', () => {
  const recent = parseRecent(null);
  const onSearch = jest.fn();
  renderToStaticMarkup(
    h(
      'div',
      null,
      h(RecentSalons, { t, recent, onClear: jest.fn(), onOpen: jest.fn() }),
      h(HomeCategories, { t, onSearch }),
    ),
  );
  expect(Button).not.toHaveBeenCalled();
  const tiles = jest.mocked(Pressable).mock.calls.map(([props]) => props);
  expect(tiles).toHaveLength(8);
  const all = tiles.find((tile) => tile.accessibilityLabel === t.catalog.allKinds)!;
  const now = jest.spyOn(performance, 'now').mockReturnValue(0);
  const press = all.onPress as () => void;
  press();
  now.mockReturnValue(299);
  press();
  expect(onSearch).toHaveBeenCalledTimes(1);
  now.mockReturnValue(300);
  press();
  expect(onSearch.mock.calls).toEqual([[undefined], [undefined]]);
});

it('opens the renamed branch by its restored slug and drops obsolete namesake labels', () => {
  const saved = parseRecent('[{"slug":" ACTIVE ","name":"Old"},{"slug":"other","name":"Old"}]');
  const recent = rememberViewed(saved, active);
  const onOpen = jest.fn();
  renderToStaticMarkup(h(RecentSalons, { t, recent, onOpen, onClear: jest.fn() }));
  const links = jest.mocked(Button).mock.calls.map(([props]) => props);
  expect(links.map((link) => link.a11yLabel ?? link.label)).toEqual([
    'Studio',
    'Old',
    t.catalog.recentClear,
  ]);
  links[0]!.onPress();
  expect(onOpen).toHaveBeenCalledWith(active);
});

it('shows live details while a deleted salon is pending and drops only its empty result on removal', async () => {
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
  const gone = { slug: 'gone', name: 'Closed' };
  let finish!: (value: { items: never[] }) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const directory = jest.fn(async ({ q }: { q: string }) =>
    q === gone.name ? pending : { items: [active] },
  );
  const api = { directory } as unknown as ClientApi;
  let details!: Map<string, DirectorySalon[]>;
  function History({ recent }: { recent: RecentSalon[] }) {
    details = useRecentDetails(api, 'pl', true, recent, [], []);
    return null;
  }
  const show = (recent: RecentSalon[]) => act(async () => root.render(h(History, { recent })));
  try {
    await show([]);
    expect(directory).not.toHaveBeenCalled();
    await show([gone, active]);
    expect(details.get(active.name)).toEqual([active]);
    expect(details.has(gone.name)).toBe(false);
    await act(async () => finish({ items: [] }));
    expect(details.get(gone.name)).toEqual([]);
    await show([active]);
    expect([...details]).toEqual([[active.name, [active]]]);
    expect(directory).toHaveBeenCalledTimes(2);
    await show([]);
    expect(details.size).toBe(0);
  } finally {
    await act(async () => root.unmount());
  }
});
