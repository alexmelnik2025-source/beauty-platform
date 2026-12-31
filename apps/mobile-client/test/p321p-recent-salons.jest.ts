import { afterEach, expect, it, jest } from '@jest/globals';
import { Text } from 'react-native';
import { Button } from '../src/ui';
import { HomeScreen } from '../src/screens/HomeScreen';
import { HomeSalonCard } from '../src/screens/home/HomeSalonCard';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import * as store from 'expo-secure-store';
import type { ClientApi, DirectorySalon } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { RecentSalons } from '../src/screens/RecentSalons';
import { savedPlaces } from '../src/screens/home/homePosition';
import { recentPlaces } from '../src/screens/home/homePlaces';
import { useRecentDetails } from '../src/screens/home/useRecentDetails';

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Text: jest.fn(() => null),
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  AppState: { addEventListener: () => ({ remove: jest.fn() }) },
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: jest.fn(() => null),
  Button: jest.fn(() => null),
}));
jest.mock('../src/OpenNow', () => ({}));
jest.mock('../src/screens/home/HomeIcon', () => ({ HomeIcon: () => null }));
jest.mock('../src/screens/home/LocationPill', () => ({ LocationPill: jest.fn(() => null) }));
jest.mock('../src/screens/home/HomeCategories', () => ({ HomeCategories: jest.fn(() => null) }));
jest.mock('../src/screens/home/HomeSalonCard', () => ({ HomeSalonCard: jest.fn(() => null) }));
jest.mock('../src/clientLocation', () => ({ clientLocation: async () => null }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn() }));

it('keeps both recent cities when a stored choice has surrounding whitespace', async () => {
  jest
    .mocked(store.getItemAsync)
    .mockResolvedValueOnce(JSON.stringify([' Łódź ', 'Łódź', 'Warszawa']));
  const places = await savedPlaces();
  expect(places).toEqual(['Łódź', 'Warszawa']);
  expect(recentPlaces(places, 'Warszawa')).toEqual(['Warszawa', 'Łódź']);
});

it('renders neither a heading nor a clear action for empty history', () => {
  expect(
    renderToStaticMarkup(
      createElement(RecentSalons, {
        t: DICTIONARIES.ru,
        recent: [],
        onOpen: jest.fn(),
        onClear: jest.fn(),
      }),
    ),
  ).toBe('');
  expect(Text).not.toHaveBeenCalled();
  expect(Button).not.toHaveBeenCalled();
});

function mount() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  return createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
}
afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});

const salon = { slug: 'studio', name: 'Studio' };
it.each(['late success', 'late failure'])(
  'ignores a %s after clearing and retrying the same salon',
  async (outcome) => {
    const root = mount();
    let resolveFirst!: (value: unknown) => void;
    let rejectFirst!: (error: Error) => void;
    const first = new Promise((resolve, reject) => {
      resolveFirst = resolve;
      rejectFirst = reject;
    });
    const other = { ...salon, slug: 'other' };
    const directory = jest
      .fn<(params: unknown, options: { signal: AbortSignal }) => Promise<unknown>>()
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce({ items: [other] });
    const api = { directory } as unknown as ClientApi;
    let details!: Map<string, DirectorySalon[]>;
    function History({ recent }: { recent: (typeof salon)[] }) {
      details = useRecentDetails(api, 'pl', true, recent, [], []);
      return null;
    }
    const show = (recent: (typeof salon)[]) =>
      act(async () => root.render(createElement(History, { recent })));
    try {
      await show([]);
      expect(directory).not.toHaveBeenCalled();
      await show([salon]);
      await show([]);
      expect(directory.mock.calls[0]![1]?.signal?.aborted).toBe(true);
      await show([salon]);
      expect(directory).toHaveBeenCalledTimes(2);
      expect(details.get(salon.name)).toEqual([other]);
      await act(async () => {
        if (outcome === 'late success') resolveFirst({ items: [salon] });
        else rejectFirst(new Error('offline'));
      });
      expect(details.get(salon.name)).toEqual([other]);
    } finally {
      await act(async () => root.unmount());
    }
  },
);

it('keeps a removed salon without borrowing details from its namesake on Home', async () => {
  const root = mount();
  const other = { ...salon, slug: 'other', city: 'Kraków' };
  const directory = jest.fn(async ({ q }: { q?: string }) => ({ items: q ? [other] : [] }));
  const api = { directory } as unknown as ClientApi;
  const noop = () => {};
  try {
    await act(async () =>
      root.render(
        createElement(HomeScreen, {
          api,
          t: DICTIONARIES.pl,
          locale: 'pl',
          recent: [salon, other],
          visible: true,
          active: true,
          onOpen: noop,
          onSearch: noop,
          onClear: noop,
          onOpenNow: noop,
          onBestRated: noop,
        }),
      ),
    );
    const cards = jest
      .mocked(HomeSalonCard)
      .mock.calls.map(([props]) => props)
      .filter((p) => p.variant === 'recent');
    expect(cards.filter((p) => p.salon.slug === other.slug).at(-1)?.details).toEqual(other);
    const removed = cards.filter((p) => p.salon.slug === salon.slug).at(-1);
    expect(removed?.salon).toEqual(salon);
    expect(removed?.details).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
  }
});
