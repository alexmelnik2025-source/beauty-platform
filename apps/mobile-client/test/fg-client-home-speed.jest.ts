import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { useRecentDetails } from '../src/screens/home/useRecentDetails';
import type { ClientApi, DirectorySalon } from '../src/api';
import { pl } from '../src/locales/pl';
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
jest.mock('../src/ui', () => ({ colors: {}, Pressable: () => null, Button: () => null }));
jest.mock('../src/OpenNow', () => ({}));
jest.mock('../src/screens/home/HomeIcon', () => ({ HomeIcon: () => null }));
jest.mock('../src/screens/home/LocationPill', () => ({ LocationPill: () => null }));
jest.mock('../src/screens/home/HomeCategories', () => ({ HomeCategories: () => null }));
jest.mock('../src/screens/home/HomeSalonCard', () => ({ HomeSalonCard: jest.fn(() => null) }));
jest.mock('../src/screens/home/homePosition', () => ({
  homePosition: async () => ({ latitude: 52, longitude: 21 }),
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
