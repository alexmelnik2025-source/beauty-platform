import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { useRecentDetails } from '../src/screens/home/useRecentDetails';
import type { ClientApi, DirectorySalon } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { pl } from '../src/locales/pl';
import { LocationPill } from '../src/screens/home/LocationPill';
import { HomeCategories } from '../src/screens/home/HomeCategories';
import { homePosition } from '../src/screens/home/homePosition';
import { Platform } from 'react-native';
import { Pressable } from '../src/ui';
import { HomeScreen } from '../src/screens/HomeScreen';
import { HomeSalonCard } from '../src/screens/home/HomeSalonCard';

jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  Text: () => null,
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  AppState: { addEventListener: () => ({ remove: jest.fn() }) },
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('../src/ui', () => ({ colors: {}, Pressable: jest.fn(() => null), Button: () => null }));
jest.mock('../src/OpenNow', () => ({}));
jest.mock('../src/screens/home/HomeIcon', () => ({ HomeIcon: () => null }));
jest.mock('../src/screens/home/LocationPill', () => ({ LocationPill: jest.fn(() => null) }));
jest.mock('../src/screens/home/HomeCategories', () => ({ HomeCategories: jest.fn(() => null) }));
jest.mock('../src/screens/home/HomeSalonCard', () => ({ HomeSalonCard: jest.fn(() => null) }));
jest.mock('../src/screens/home/homePosition', () => ({
  homePosition: jest.fn(async () => ({ latitude: 52, longitude: 21 })),
}));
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
it('reuses nearby details and updates only the selected heart', async () => {
  const root = mount();
  const salons = ['a', 'b', 'c'].map((slug) => ({
    slug,
    name: slug,
    city: 'Warszawa',
    rating: 5,
    reviewCount: 1,
    distanceKm: 1,
  }));
  const directory = jest.fn(async ({ near }: { near?: unknown }) => ({
    items: near ? salons.slice(2) : salons.slice(0, 2),
  }));
  const addFavorite = jest.fn(async () => ({}));
  const api = {
    signedIn: true,
    directory,
    favorites: async () => ({ items: [] }),
    addFavorite,
  } as unknown as ClientApi;
  const noop = jest.fn<() => void>();
  const show = (recent: typeof salons) =>
    act(async () =>
      root.render(
        createElement(HomeScreen, {
          api,
          t: pl,
          locale: 'pl',
          recent,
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
  const card = jest.mocked(HomeSalonCard);
  try {
    await show([]);
    await show(salons);
    expect(directory).toHaveBeenCalledTimes(2);
    expect(
      card.mock.calls.find(([p]) => p.variant === 'recent' && p.salon.slug === 'c')?.[0].details,
    ).toBe(salons[2]);
    const first = card.mock.calls
      .filter(([p]) => p.variant === 'recommended' && p.salon.slug === 'a')
      .at(-1)![0];
    card.mockClear();
    await act(async () => {
      first.onFavorite!();
    });
    expect(addFavorite).toHaveBeenCalledWith('a');
    expect(card.mock.lastCall![0].saved).toBe(true);
    for (const [p] of card.mock.calls) {
      expect(p.variant).toBe('recommended');
      expect(p.salon.slug).toBe('a');
    }
    expect(directory).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
  }
});

it('cancels only the search covered by a late nearby result', async () => {
  const root = mount();
  const recent = [
    { slug: 'a', name: 'A' },
    { slug: 'b', name: 'B' },
  ];
  const pending = new Map<string, { signal: AbortSignal; finish: () => void }>();
  const directory = jest.fn(
    ({ q }: { q: string }, { signal }: { signal: AbortSignal }) =>
      new Promise((resolve) =>
        pending.set(q, {
          signal,
          finish: () => resolve({ items: recent.filter((s) => s.name === q) }),
        }),
      ),
  );
  const api = { directory } as unknown as ClientApi;
  const render = jest.fn<(details: Map<string, DirectorySalon[]>) => void>();
  function History({ nearby }: { nearby: DirectorySalon[] }) {
    render(useRecentDetails(api, 'pl', true, recent, [], nearby));
    return null;
  }
  try {
    await act(async () => root.render(createElement(History, { nearby: [] })));
    await act(async () =>
      root.render(createElement(History, { nearby: [recent[0] as DirectorySalon] })),
    );
    expect(directory).toHaveBeenCalledTimes(2);
    expect(pending.get('A')!.signal.aborted).toBe(true);
    expect(pending.get('B')!.signal.aborted).toBe(false);
    await act(async () => pending.get('B')!.finish());
    expect(render.mock.lastCall![0].get('B')).toEqual([recent[1]]);
    render.mockClear();
    await act(async () => pending.get('A')!.finish());
    expect(render).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});

async function openHome(
  directory: (params: { near?: { latitude: number } }) => Promise<unknown>,
  recent: Parameters<typeof HomeScreen>[0]['recent'] = [],
) {
  const root = mount();
  const onClear = jest.fn<() => void>();
  const onSearch = jest.fn<Parameters<typeof HomeScreen>[0]['onSearch']>();
  const noop = () => {};
  const api = { directory } as unknown as ClientApi;
  const show = (locale: 'pl' | 'ru') =>
    act(async () =>
      root.render(
        createElement(HomeScreen, {
          api,
          t: DICTIONARIES[locale],
          locale,
          recent,
          visible: true,
          active: true,
          onOpen: noop,
          onSearch,
          onClear,
          onOpenNow: noop,
          onBestRated: noop,
        }),
      ),
    );
  await show('pl');
  return {
    show,
    onClear,
    onSearch,
    location: () => jest.mocked(LocationPill).mock.lastCall![0],
    search: () => jest.mocked(HomeCategories).mock.lastCall![0].onSearch,
    close: () => act(async () => root.unmount()),
  };
}

it('passes the current manual city with every category and clears it on GPS selection', async () => {
  const home = await openHome(async () => ({ items: [] }));
  try {
    await act(async () => home.location().onSelect('Kraków'));
    home.search()('barber');
    home.search()('nails');
    await act(async () => home.location().onSelect('Warszawa, Wola'));
    await home.show('ru');
    expect(home.location().name).toBe('Warszawa, Wola');
    home.search()();
    await act(async () => home.location().onSelect(null));
    home.search()('massage');
    expect(home.onSearch.mock.calls).toEqual([
      ['barber', 'Kraków'],
      ['nails', 'Kraków'],
      [undefined, 'Warszawa'],
      ['massage', undefined],
    ]);
  } finally {
    await home.close();
  }
});

it('drops the previous nearby city while results for new coordinates are pending', async () => {
  const next = Promise.withResolvers<{ items: unknown[] }>();
  const nearby = (city: string) => ({ items: [{ slug: city, name: city, city, distanceKm: 1 }] });
  const home = await openHome(async ({ near }) =>
    !near ? { items: [] } : near.latitude === 52 ? nearby('Łódź') : next.promise,
  );
  try {
    expect(home.location().gps).toBe('Łódź');
    jest.mocked(homePosition).mockResolvedValueOnce({ latitude: 50, longitude: 20 });
    await act(async () => home.location().onRefresh());
    expect(home.location().gps).toBe(pl.catalog.near);
    await act(async () => next.resolve(nearby('Kraków')));
    expect(home.location().gps).toBe('Kraków');
  } finally {
    next.resolve({ items: [] });
    await home.close();
  }
});

it.each(['ios', 'android'] as const)('names the history being cleared on %s', async (os) => {
  jest.replaceProperty(Platform, 'OS', os);
  const home = await openHome(async () => ({ items: [] }), [{ slug: 'a', name: 'A' }]);
  try {
    await home.show('ru');
    const clear = jest
      .mocked(Pressable)
      .mock.calls.filter(([p]) => p.onPress === home.onClear)
      .at(-1)?.[0];
    const { catalog } = DICTIONARIES.ru;
    expect(clear?.accessibilityLabel).toBe(`${catalog.clearLanguages}: ${catalog.recent}`);
  } finally {
    await home.close();
  }
});
