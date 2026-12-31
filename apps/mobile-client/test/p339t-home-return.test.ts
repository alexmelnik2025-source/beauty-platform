import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientApi, Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { homePosition } from '../src/screens/home/homePosition';
import { HomeScreen } from '../src/screens/HomeScreen';

let label: string | undefined;
function childrenOnly({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (styles: unknown) => styles },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  ScrollView: childrenOnly,
  View: childrenOnly,
  Text: () => null,
  Image: () => null,
  PanResponder: { create: () => ({}) },
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: () => null,
  Pressable: (props: {
    children: ReactNode;
    accessibilityState?: { expanded?: boolean };
    accessibilityLabel?: string;
  }) => {
    if (props.accessibilityState?.expanded === false) label = props.accessibilityLabel;
    return props.children;
  },
  ErrorText: () => null,
}));
vi.mock('../src/screens/FavoritesView', () => ({}));
vi.mock('../src/screens/home/HomeCategories', () => ({ HomeCategories: () => null }));
vi.mock('../src/screens/home/HomeIcon', () => ({ HomeIcon: () => null }));
vi.mock('../src/screens/home/homePosition', () => ({
  homePosition: vi.fn(async () => null),
  savedPlaces: async () => [],
}));
vi.mock('../src/screens/home/HomeSalonCard', () => ({ HomeSalonCard: () => null }));
let root: ReturnType<typeof createRoot> | undefined;
async function mount(directory: ReturnType<typeof vi.fn>, locale: Locale = 'pl') {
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
    }) as unknown as Element,
  );
  const api = { directory } as unknown as ClientApi;
  const render = (visible: boolean) =>
    act(async () =>
      root!.render(
        createElement(HomeScreen, {
          api,
          locale,
          t: DICTIONARIES[locale],
          active: true,
          visible,
          recent: [],
          onSearch: vi.fn(),
          onOpen: vi.fn(),
          onClear: vi.fn(),
          onOpenNow: vi.fn(),
          onBestRated: vi.fn(),
        }),
      ),
    );
  await render(true);
  return render;
}

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const lookup = vi.hoisted(() => vi.fn());
vi.mock('expo-location', () => ({ reverseGeocodeAsync: lookup }));
vi.mock(
  '../src/screens/home/homeDistrict',
  () => import('../src/screens/home/homeDistrict.native'),
);

it('keeps the new district when the previous visit resolves after leaving home', async () => {
  const old = Promise.withResolvers<unknown>();
  lookup.mockReturnValueOnce(old.promise).mockResolvedValueOnce([{ district: 'Wola' }]);
  vi.mocked(homePosition).mockResolvedValue({ latitude: 52, longitude: 21 });
  const render = await mount(vi.fn().mockResolvedValue({ items: [] }));
  await render(false);
  await render(true);
  expect(label).toContain('Wola');
  const current = label;
  await act(async () => old.resolve([{ district: 'Ochota' }]));
  expect(label).toBe(current);
});
