import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClientApi, Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { HomeScreen } from '../src/screens/HomeScreen';
import { homeWords } from '../src/screens/homeWords';
import { homePosition } from '../src/screens/home/homePosition';

type NodeProps = {
  children?: ReactNode;
  role?: string;
  accessibilityLabel?: string;
  label?: string;
  onPress?: () => void;
  style?: { width?: number };
};

// Track mounted controls only, including multiple cards for the same salon.
const mounted = new Set<NodeProps>();
function Container(props: NodeProps) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : (props.children ?? null);
}
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2 }),
  View: Container,
  ScrollView: Container,
  Text: Container,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: Container,
  Button: Container,
  ErrorText: Container,
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/screens/FavoritesView', () => ({}));
vi.mock('../src/screens/home/HomeIcon', () => ({ HomeIcon: () => null }));
vi.mock('../src/screens/home/LocationPill', () => ({ LocationPill: () => null }));
vi.mock('../src/screens/home/homePosition', () => ({ homePosition: vi.fn() }));

let root: Root;
const position = { latitude: 52.23, longitude: 21.01 };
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
    }) as unknown as Element,
  );
  vi.mocked(homePosition).mockResolvedValue(position);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.pl;
const studio = {
  slug: 'studio',
  name: 'Studio na Starym Mieście',
  city: 'Warszawa',
  distanceKm: 1,
};
const controls = (name: string) =>
  [...mounted].filter((p) => p.onPress && (p.accessibilityLabel ?? p.label) === name);
const texts = (role: string) => [...mounted].filter((p) => p.role === role).map((p) => p.children);
async function press(name: string) {
  const matches = controls(name);
  expect(matches).toHaveLength(1);
  await act(async () => {
    matches[0]!.onPress!();
  });
}

function home(directory: ReturnType<typeof vi.fn>) {
  const favorites = vi.fn(async () => ({ items: [] }));
  const api = { directory, signedIn: true, favorites } as unknown as ClientApi;
  const actions = {
    onSearch: vi.fn(),
    onOpen: vi.fn(),
    onClear: vi.fn(),
    onOpenNow: vi.fn(),
    onBestRated: vi.fn(),
  };
  const render = (locale: Locale = 'pl') =>
    act(async () =>
      root.render(
        createElement(HomeScreen, {
          api,
          locale,
          t: DICTIONARIES[locale],
          visible: true,
          active: true,
          recent: [],
          ...actions,
        }),
      ),
    );
  return { render, favorites, ...actions };
}

it('keeps search and category navigation available to a first-time client with both lists empty at 320px', async () => {
  const directory = vi.fn(async () => ({ items: [], openNowCount: 0 }));
  const screen = home(directory);
  await screen.render();
  expect(directory).toHaveBeenCalledTimes(2);
  expect(screen.favorites).not.toHaveBeenCalled();
  expect(texts('status')).toEqual([t.discovery.noRecommendations]);
  expect(texts('heading')).not.toContain(t.catalog.near);
  expect(texts('heading')).not.toContain(t.catalog.recent);
  expect(controls(t.retry)).toHaveLength(0);
  await press(homeWords('pl').search);
  await press(t.specialty.barber);
  expect(screen.onSearch.mock.calls).toEqual([
    [undefined, undefined],
    ['barber', undefined],
  ]);
  // Nothing is rated yet: no heading above an empty place.
  expect(controls(t.catalog.allKinds + ': ' + homeWords('pl').best)).toHaveLength(0);
});

it('shows "best rated" with its link only when a rated salon is under it', async () => {
  const rated = { ...studio, rating: 4.9, reviewCount: 12 };
  const screen = home(vi.fn(async () => ({ items: [rated], openNowCount: 0 })));
  await screen.render();
  await press(t.catalog.allKinds + ': ' + homeWords('pl').best);
  expect(screen.onBestRated).toHaveBeenCalledTimes(1);
});

it('keeps only the current language cards and open count when both previous reads finish late', async () => {
  const old = Promise.withResolvers<unknown>();
  const directory = vi.fn(({ near }, { locale }) =>
    locale === 'pl'
      ? old.promise
      : Promise.resolve({ items: near ? [] : [studio], openNowCount: 1 }),
  );
  const screen = home(directory);
  await screen.render();
  expect(texts('status')).toEqual([t.loading]);
  await screen.render('en');
  expect(directory.mock.calls.slice(0, 2).map(([, options]) => options.signal.aborted)).toEqual([
    true,
    true,
  ]);
  await act(async () =>
    old.resolve({
      items: [{ ...studio, name: 'Old', slug: 'old', rating: 5, reviewCount: 2 }],
      openNowCount: 9,
    }),
  );
  expect(controls('Old')).toHaveLength(0);
  expect(texts('status')).toEqual([]);
  expect(controls(DICTIONARIES.en.catalog.openNow + ' (9)')).toHaveLength(0);
  await press(DICTIONARIES.en.catalog.openNow + ' (1)');
  expect(screen.onOpenNow).toHaveBeenCalledTimes(1);
  expect([...mounted].filter((p) => p.style?.width === 280)).toHaveLength(1);
  await press(studio.name);
  expect(screen.onOpen).toHaveBeenCalledWith(studio);
});

it('refreshes both lists on retry and removes the last nearby card when its replacement is empty', async () => {
  const directory = vi.fn(async ({ near }, { refresh }) => {
    if (refresh) return { items: [], openNowCount: 0 };
    if (near) return { items: [studio], openNowCount: 0 };
    throw new TypeError('offline');
  });
  const screen = home(directory);
  await screen.render();
  expect(texts('heading')).toContain(t.catalog.near);
  expect(controls(studio.name)).toHaveLength(1);
  await press(t.retry);
  expect(
    directory.mock.calls.filter(([, options]) => options.refresh).map(([query]) => query),
  ).toEqual([
    expect.objectContaining({ bestRated: true }),
    expect.objectContaining({ near: position }),
  ]);
  expect(controls(studio.name)).toHaveLength(0);
  expect(texts('heading')).not.toContain(t.catalog.near);
  expect(controls(t.retry)).toHaveLength(0);
  expect(texts('status')).toEqual([t.discovery.noRecommendations]);
});
