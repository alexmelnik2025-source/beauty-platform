import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { TextProps } from 'react-native';
import { ApiError, ClientApi, type FavoriteSalon } from '../src/api';
import { distinctFavoriteSalons } from '../src/favorite';
import { pl as t } from '../src/locales/pl';
import { FavoritesView, removeEntry } from '../src/screens/FavoritesView';
import { Button } from '../src/ui';

const mockText = jest.fn((_props: TextProps) => null);
jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: (props: TextProps) => mockText(props),
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Button: jest.fn(() => null),
}));

const salon: FavoriteSalon = {
  slug: 'studio',
  name: 'Studio',
  bookable: false,
  timezone: 'Europe/Warsaw',
  todayHours: [],
  addressLine: '',
  postalCode: '',
  state: null,
  city: 'Warszawa',
  addedAt: '2026-12-01',
};

it('preserves every first usable card across large overlapping pages', () => {
  const page = Array.from({ length: 2000 }, (_, i) => ({ ...salon, slug: 'studio-' + i }));
  const stale = page.map((item) => ({
    ...item,
    slug: ' ' + item.slug.toUpperCase() + ' ',
    bookable: true,
  }));
  const items = [{ ...page[0]!, name: ' ' }, ...page, ...stale.reverse(), salon];
  expect(distinctFavoriteSalons(items)).toEqual([...page, salon]);
});

afterEach(() => {
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('retries from the expanded native menu after a failed 404 check and clears the last card once', async () => {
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
  const api = new ClientApi('', { get: async () => 'test', set: jest.fn(async () => {}) });
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const remove = jest.spyOn(api, 'removeFavorite').mockRejectedValue(new ApiError(404, 'missing'));
  const offline = new TypeError('offline');
  const reload = jest
    .spyOn(api, 'favorites')
    .mockRejectedValueOnce(offline)
    .mockResolvedValueOnce({ items: [] });
  const report = jest.fn();
  function Screen() {
    const [items, setItems] = useState([salon]);
    return h(FavoritesView, {
      items,
      t,
      locale: 'pl',
      onBook: jest.fn(),
      onOpen: jest.fn(),
      async onRemove(slug) {
        try {
          await removeEntry(api, 'favorites', slug);
          setItems((current) => current.filter((item) => item.slug !== slug));
        } catch (error) {
          report(error);
        }
      },
    });
  }
  const buttons = jest.mocked(Button);
  function action(label: string) {
    return buttons.mock.calls.findLast(([p]) => p.a11yLabel === label + ': Studio')![0];
  }
  try {
    act(() => root.render(h(Screen)));
    expect(buttons).toHaveBeenCalledTimes(1);
    act(() => action(t.catalog.more).onPress());
    const first = action(t.favorites.remove);
    await act(async () => {
      first.onPress();
      first.onPress();
    });
    expect(remove.mock.calls).toEqual([['studio']]);
    expect(report).toHaveBeenCalledWith(offline);
    const retry = action(t.favorites.remove);
    expect(retry.busy).toBe(false);
    expect(retry.disabled).toBe(false);
    mockText.mockClear();
    await act(async () => retry.onPress());
    expect(remove.mock.calls).toEqual([['studio'], ['studio']]);
    expect(reload).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledTimes(1);
    expect(mockText.mock.lastCall![0]).toMatchObject({
      role: 'status',
      children: t.favorites.empty,
    });
  } finally {
    act(() => root.unmount());
  }
});
