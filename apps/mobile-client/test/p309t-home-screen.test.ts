import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientApi } from '../src/api';
import { pl } from '../src/locales/pl';
import { homePosition } from '../src/screens/home/homePosition';
import { HomeScreen } from '../src/screens/HomeScreen';

const text = vi.fn();
const card = vi.fn();
const button = vi.fn();
vi.mock('react-native', () => {
  const wrap = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'web' },
    StyleSheet: { create: (styles: unknown) => styles },
    AppState: { addEventListener: () => ({ remove: vi.fn() }) },
    View: wrap,
    ScrollView: wrap,
    Text: ({ children }: { children: ReactNode }) => {
      text(children);
      return null;
    },
  };
});
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: () => null,
  Button: (props: unknown) => button(props),
  ErrorText: () => null,
}));
vi.mock('../src/screens/FavoritesView', () => ({}));
vi.mock('../src/screens/home/HomeCategories', () => ({ HomeCategories: () => null }));
vi.mock('../src/screens/home/HomeIcon', () => ({ HomeIcon: () => null }));
vi.mock('../src/screens/home/LocationPill', () => ({ LocationPill: () => null }));
vi.mock('../src/screens/home/homePosition', () => ({ homePosition: vi.fn(async () => null) }));
vi.mock('../src/screens/home/homeDistrict', () => ({ homeDistrict: async () => null }));
vi.mock('../src/screens/home/HomeSalonCard', () => ({
  HomeSalonCard: ({ salon }: { salon: unknown }) => card(salon),
}));

let root: ReturnType<typeof createRoot>;
const studio = { slug: 'studio', name: 'Studio', city: 'Warszawa' };
async function renderHome(response: unknown, nearby?: unknown) {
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
  const directory = vi
    .fn()
    .mockResolvedValueOnce(response)
    .mockResolvedValue({ items: [studio] });
  if (nearby) {
    vi.mocked(homePosition).mockResolvedValueOnce({ latitude: 52, longitude: 21 });
    directory.mockResolvedValueOnce(nearby);
  }
  const noop = () => {};
  await act(async () =>
    root.render(
      createElement(HomeScreen, {
        api: { directory } as unknown as ClientApi,
        t: pl,
        locale: 'pl',
        active: true,
        visible: true,
        recent: [],
        onSearch: noop,
        onOpen: noop,
        onClear: noop,
        onOpenNow: noop,
        onBestRated: noop,
      }),
    ),
  );
  return directory;
}

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('allows retry if no row has a usable salon identifier', async () => {
  await renderHome({ items: [{ slug: ' ', name: 'Incomplete' }] });
  expect(card).not.toHaveBeenCalled();
  expect(button).toHaveBeenCalledWith(expect.objectContaining({ label: pl.retry }));
});

it('offers a fresh request when the recommendations list is missing', async () => {
  const directory = await renderHome({});
  expect(text).not.toHaveBeenCalledWith(pl.discovery.noRecommendations);
  const retry = button.mock.calls.find(([p]) => p.label === pl.retry);
  expect(retry).toBeDefined();
  await act(async () => retry![0].onPress());
  expect(directory).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ refresh: true }),
  );
  expect(card).toHaveBeenCalledWith(studio);
});

it('keeps usable recommendations when a row is missing or cannot be opened', async () => {
  await renderHome({ items: [null, { name: 'Missing slug' }, { slug: 'unnamed' }, studio] });
  expect(card.mock.calls).toEqual([[studio]]);
});

it('shows the empty state for a valid empty list', async () => {
  await renderHome({ items: [] });
  expect(text).toHaveBeenCalledWith(pl.discovery.noRecommendations);
  expect(button).not.toHaveBeenCalled();
});

it('keeps nearby salons with a valid distance when another row lacks a slug', async () => {
  const close = { ...studio, distanceKm: 1 };
  await renderHome({ items: [] }, { items: [null, { name: 'No slug', distanceKm: 0.1 }, close] });
  expect(card.mock.calls).toEqual([[close]]);
});

it('keeps the open-now count when the directory omits recommendations', async () => {
  await renderHome({ openNowCount: 3 });
  expect(button).toHaveBeenCalledWith(
    expect.objectContaining({ label: pl.catalog.openNow + ' (3)' }),
  );
  expect(button).toHaveBeenCalledWith(expect.objectContaining({ label: pl.retry }));
});
