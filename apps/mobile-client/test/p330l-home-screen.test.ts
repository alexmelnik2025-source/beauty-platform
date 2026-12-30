import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientApi, Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { homePosition } from '../src/screens/home/homePosition';
import { HomeScreen } from '../src/screens/HomeScreen';
import { matchingPlaces, recentPlaces } from '../src/screens/home/homePlaces';
import { homeWords } from '../src/screens/homeWords';

const button = vi.fn();
const press = vi.fn();
const location = vi.fn();
const card = vi.fn();
const text = vi.fn();
const error = vi.fn();
const group = vi.fn();
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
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

it('skips empty place labels and separator-only districts', () => {
  const rows = [
    { city: '  ', addressLine: 'Wola' },
    { city: '-', addressLine: '' },
    { city: 'Warszawa', addressLine: 'Prosta 2, -, Wola' },
  ];
  expect(matchingPlaces(rows, 'war')).toEqual(['Warszawa', 'Warszawa, Wola']);
  expect(matchingPlaces(rows, '-')).toEqual([]);
  expect(recentPlaces(['Warszawa', 'Łódź'], '  ')).toEqual(['Warszawa', 'Łódź']);
});

it.each(['  ', '-', null, {}])(
  'uses the nearby label for an unusable web city %j',
  async (city) => {
    vi.mocked(homePosition).mockResolvedValueOnce({ latitude: 52, longitude: 21 });
    const directory = vi
      .fn()
      .mockResolvedValueOnce({ items: [] })
      .mockResolvedValueOnce({
        items: [{ slug: 'close', name: 'Close', distanceKm: 1, city }],
      });
    await mount(directory);
    expect(location).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: DICTIONARIES.pl.catalog.near }),
    );
  },
);

it.each(['success', 'failure', 'count only'])(
  'defers a late %s until returning without repeating the directory request',
  async (outcome) => {
    let finish!: () => void;
    const slow = new Promise((resolve, reject) => {
      finish = () => {
        if (outcome === 'failure') reject(new TypeError('offline'));
        else if (outcome === 'count only') resolve({ openNowCount: 3 });
        else resolve({ items: [{ slug: 'studio', name: 'Studio' }], openNowCount: 3 });
      };
    });
    const directory = vi.fn().mockReturnValue(slow);
    const render = await mount(directory);
    await render(false);
    await act(async () => finish());
    expect(card).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(button).not.toHaveBeenCalled();
    await render(true);
    if (outcome !== 'failure')
      expect(button).toHaveBeenCalledWith(
        expect.objectContaining({ label: DICTIONARIES.pl.catalog.openNow + ' (3)' }),
      );
    if (outcome === 'success') expect(card).toHaveBeenCalled();
    else
      expect(button).toHaveBeenCalledWith(
        expect.objectContaining({ label: DICTIONARIES.pl.retry }),
      );
    await render(false);
    await render(true);
    expect(directory).toHaveBeenCalledTimes(1);
  },
);

it('discards a hidden result when a different district is selected', async () => {
  let finish!: () => void;
  const slow = new Promise((resolve) => {
    finish = () => resolve({ items: [{ slug: 'old', name: 'Old' }], openNowCount: 9 });
  });
  const directory = vi.fn().mockReturnValueOnce(slow).mockResolvedValue({ items: [] });
  const render = await mount(directory);
  const select = location.mock.lastCall![0].onSelect;
  await render(false);
  await act(async () => finish());
  await act(async () => select('Warszawa, Wola'));
  await render(true);
  expect(directory.mock.calls[0]![1].signal.aborted).toBe(true);
  expect(card).not.toHaveBeenCalled();
  expect(button).not.toHaveBeenCalled();
  expect(text).toHaveBeenCalledWith(
    expect.objectContaining({
      role: 'status',
      'aria-live': 'polite',
      children: DICTIONARIES.pl.discovery.noRecommendations,
    }),
  );
});

it('loads a district once on double selection with large text at 320px', async () => {
  const directory = vi.fn().mockResolvedValue({ items: [] });
  await mount(directory, 'uk');
  const select = location.mock.lastCall![0].onSelect;
  await act(async () => {
    select('Warszawa, Wola');
    select('Warszawa, Wola');
  });
  expect(directory).toHaveBeenCalledTimes(2);
  expect(directory).toHaveBeenLastCalledWith(
    expect.objectContaining({ q: 'Wola' }),
    expect.anything(),
  );
  expect(group).toHaveBeenCalledWith(
    expect.objectContaining({ role: 'group', accessibilityLabel: homeWords('uk').location }),
  );
  expect(press).toHaveBeenCalledWith(
    expect.objectContaining({
      role: 'button',
      accessibilityLabel: homeWords('uk').search,
      style: expect.arrayContaining([expect.objectContaining({ flexDirection: 'column' })]),
    }),
  );
});
