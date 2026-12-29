import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientApi, Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { homePosition } from '../src/screens/home/homePosition';
import { HomeScreen } from '../src/screens/HomeScreen';
import { homeWords, reviewCount } from '../src/screens/homeWords';

const button = vi.fn();
const press = vi.fn();
const location = vi.fn();
const card = vi.fn();
const text = vi.fn();
const error = vi.fn();
const group = vi.fn();
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (styles: unknown) => styles },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  View: ({ children, ...props }: { children: ReactNode }) => {
    group(props);
    return children;
  },
  Text: (props: unknown) => text(props),
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: (props: unknown) => button(props),
  Pressable: (props: { children: ReactNode }) => {
    press(props);
    return props.children;
  },
  ErrorText: ({ children }: { children: string }) => error(children),
}));
vi.mock('../src/screens/FavoritesView', () => ({}));
vi.mock('../src/screens/home/HomeCategories', () => ({ HomeCategories: () => null }));
vi.mock('../src/screens/home/HomeIcon', () => ({ HomeIcon: () => null }));
vi.mock('../src/screens/home/LocationPill', () => ({
  LocationPill: (props: unknown) => location(props),
}));
vi.mock('../src/screens/home/homePosition', () => ({ homePosition: vi.fn(async () => null) }));
vi.mock('../src/screens/home/HomeSalonCard', () => ({
  HomeSalonCard: (props: unknown) => card(props),
}));

let root: ReturnType<typeof createRoot>;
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
  const onSearch = vi.fn();
  await act(async () =>
    root.render(
      createElement(HomeScreen, {
        api: { directory } as unknown as ClientApi,
        locale,
        t: DICTIONARIES[locale],
        active: true,
        visible: true,
        recent: [],
        onSearch,
        onOpen: vi.fn(),
        onClear: vi.fn(),
        onOpenNow: vi.fn(),
        onBestRated: vi.fn(),
      }),
    ),
  );
  return onSearch;
}

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each([
  ['pl', 'opinia', 'opinie', 'opinii'],
  ['en', 'review', 'reviews', 'reviews'],
  ['uk', 'відгук', 'відгуки', 'відгуків'],
  ['ru', 'отзыв', 'отзыва', 'отзывов'],
] as const)(
  'keeps search accessible at 320px and 200%% without GPS or results (%s)',
  async (locale, one, few, many) => {
    const t = DICTIONARIES[locale];
    const words = homeWords(locale);
    const directory = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValue({ items: [], openNowCount: 0 });
    const search = await mount(directory, locale);
    expect(error).toHaveBeenCalledWith(t.error.network);
    expect(button).toHaveBeenCalledWith(expect.objectContaining({ label: t.retry }));
    const retry = button.mock.lastCall![0].onPress;
    await act(async () => {
      retry();
      retry();
    });
    expect(directory).toHaveBeenCalledTimes(2);
    expect(directory).toHaveBeenLastCalledWith(
      expect.objectContaining({ bestRated: true }),
      expect.objectContaining({ locale, refresh: true }),
    );
    expect(location).toHaveBeenLastCalledWith(
      expect.objectContaining({ gps: null, name: 'Warszawa' }),
    );
    expect(card).not.toHaveBeenCalled();
    expect(text).toHaveBeenCalledWith(
      expect.objectContaining({
        role: 'status',
        'aria-live': 'polite',
        children: t.discovery.noRecommendations,
      }),
    );
    expect(group).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'group', accessibilityLabel: words.location }),
    );
    const control = press.mock.calls.find(([p]) => p.accessibilityLabel === words.search)?.[0];
    expect(control.role).toBe('button');
    expect(control.style).toContainEqual(expect.objectContaining({ flexDirection: 'column' }));
    expect(text).toHaveBeenCalledWith(
      expect.objectContaining({
        children: t.catalog.searchGo,
        style: expect.arrayContaining([expect.objectContaining({ maxWidth: '100%' })]),
      }),
    );
    control.onPress();
    expect(search).toHaveBeenCalledWith(undefined, undefined);
    for (const label of [
      words.search,
      words.location,
      t.catalog.searchGo,
      t.discovery.noRecommendations,
      t.error.network,
      t.retry,
    ])
      expect(label).toMatch(/\S/);
    expect([1, 2, 5].map((n) => reviewCount(locale, n))).toEqual([
      '1 ' + one,
      '2 ' + few,
      '5 ' + many,
    ]);
  },
);

it('ignores a late nearby response after retrying the directory', async () => {
  const place = { latitude: 52, longitude: 21 };
  vi.mocked(homePosition).mockResolvedValueOnce(place).mockResolvedValueOnce(place);
  const fresh = { slug: 'fresh', name: 'Fresh', distanceKm: 1 };
  let finish!: (value: unknown) => void;
  const old = new Promise((resolve) => {
    finish = resolve;
  });
  const directory = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockReturnValueOnce(old)
    .mockResolvedValueOnce({ items: [null, { slug: ' ' }, fresh], openNowCount: 2 })
    .mockResolvedValueOnce({ items: [fresh] });
  await mount(directory);
  const signal = directory.mock.calls[1]![1].signal;
  await act(async () => button.mock.lastCall![0].onPress());
  await act(async () => finish({ items: [{ ...fresh, slug: 'stale' }] }));
  expect(card.mock.calls.map(([p]) => p.salon.slug)).not.toContain('stale');
  expect(signal.aborted).toBe(true);
  expect(directory).toHaveBeenLastCalledWith(
    expect.objectContaining({ near: place }),
    expect.objectContaining({ refresh: true }),
  );
  for (const variant of ['recommended', 'nearby'])
    expect(card).toHaveBeenCalledWith(expect.objectContaining({ salon: fresh, variant }));
  expect(button).toHaveBeenCalledWith(
    expect.objectContaining({ label: DICTIONARIES.pl.catalog.openNow + ' (2)' }),
  );
});
