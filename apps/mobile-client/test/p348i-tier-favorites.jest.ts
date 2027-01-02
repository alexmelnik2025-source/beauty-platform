import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { TextProps } from 'react-native';
import type { ClientApi, FavoriteSalon } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { FavoritesView } from '../src/screens/FavoritesView';
import { ProfileCatalogContext } from '../src/screens/ProfileEmpty';
import { SalonTierRow } from '../src/screens/SalonTierRow';
import { useLargeText } from '../src/screens/useLargeText.native';
import { Button } from '../src/ui';

type Row = {
  children: ReactNode;
  onPress: () => void;
  'aria-describedby': string;
};
const mockRow = jest.fn((props: Row) => props.children);
const mockText = jest.fn((_props: TextProps) => null);
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: (props: TextProps) => mockText(props),
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Disclosure: ({ children }: { children: ReactNode }) => children,
  Button: jest.fn(() => null),
  Pressable: (props: Row) => mockRow(props),
}));
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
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
});
afterEach(() => {
  act(() => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const longName = 'Studio'.repeat(30);
const current = { name: longName };
const top = { bookingSlug: 'a', enabled: true, tier: { current, next: null } };
const onPress = jest.fn();
function Salon({ api, slug }: { api: ClientApi; slug: string }) {
  return h(SalonTierRow, { api, slug, large: useLargeText(), t, locale: 'pl', onPress });
}
function showTier(api: ClientApi, slug = 'a') {
  return act(async () => root.render(h(Salon, { api, slug })));
}

it.each([
  { tier: null },
  { tier: { current: null, next: null } },
  { tier: { current: { name: '  ' }, next: null } },
  { tier: { current } },
  { tier: { current, basis: 'visits', next: { name: 'Gold', missing: -1 } } },
  { enabled: false },
])('hides an unavailable tier (%#) even when another salon has one', async (fields) => {
  const items = [
    { ...top, bookingSlug: 'b' },
    { ...top, ...fields },
  ];
  await showTier({ loyalty: async () => ({ items }) } as unknown as ClientApi);
  expect(mockRow).not.toHaveBeenCalled();
  expect(mockText).not.toHaveBeenCalled();
});

it('links the full progress hint at large text and accepts another tap after the double tap', async () => {
  const next = { name: 'Gold'.repeat(30), missing: 2 };
  const items = [{ ...top, tier: { current, basis: 'visits', next } }];
  await showTier({ loyalty: async () => ({ items }) } as unknown as ClientApi);
  const title = 'Twój poziom: ' + longName;
  const detail = 'Do poziomu „' + next.name + '” brakuje wizyt: 2';
  const row = mockRow.mock.lastCall![0];
  expect(row).toMatchObject({
    role: 'button',
    accessibilityLabel: title,
    accessibilityHint: detail + '. ' + t.bonuses.tab,
  });
  expect(row['aria-describedby']).toBeTruthy();
  const labels = mockText.mock.calls.map(([p]) => p);
  expect(labels.find((p) => p.nativeID === row['aria-describedby'])?.children).toBe(detail);
  expect(labels.map((p) => p.children)).toContain(title);
  expect(labels.map((p) => p.children)).not.toContain(longName);
  for (const label of labels) expect(label.numberOfLines).toBeUndefined();
  const clock = jest.spyOn(performance, 'now').mockReturnValue(100);
  row.onPress();
  row.onPress();
  expect(onPress).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(500);
  row.onPress();
  expect(onPress).toHaveBeenCalledTimes(2);
});

it('recovers on reopening and ignores the earlier request for the same salon', async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const loyalty = jest
    .fn<() => Promise<unknown>>()
    .mockReturnValueOnce(pending)
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({ items: [null, top] });
  const api = { loyalty } as unknown as ClientApi;
  await showTier(api);
  await showTier(api, 'b');
  expect(mockRow).not.toHaveBeenCalled();
  await showTier(api);
  expect(mockText.mock.calls.map(([p]) => p.children)).toContain(t.bonuses.tierTop);
  mockRow.mockClear();
  await act(async () =>
    finish({ items: [{ ...top, tier: { current: { name: 'Old' }, next: null } }] }),
  );
  expect(mockRow).not.toHaveBeenCalled();
});

const salon = {
  slug: 'a',
  name: longName,
  bookable: true,
  city: 'Warszawa',
  addressLine: '',
  postalCode: '',
  state: null,
  addedAt: '2026-12-01',
  timezone: 'Europe/Warsaw',
  todayHours: [],
};
const favorites = {
  t,
  locale: 'pl',
  onOpen: jest.fn(),
  onBook: jest.fn(),
  onRemove: jest.fn(async () => {}),
} as const;
const buttons = () => jest.mocked(Button).mock.calls.map(([p]) => p);
function action(label: string, name = longName) {
  return buttons().find((p) => p.a11yLabel === label + ': ' + name)!;
}

it.each([[], [null, { ...salon, slug: ' ' }, { ...salon, name: '' }]].map((items) => ({ items })))(
  'offers just one catalog action for empty or incomplete favorites ($#)',
  ({ items }) => {
    const open = jest.fn();
    act(() =>
      root.render(
        h(
          ProfileCatalogContext.Provider,
          { value: open },
          h(FavoritesView, { ...favorites, items: items as FavoriteSalon[] }),
        ),
      ),
    );
    expect(mockText.mock.lastCall![0]).toMatchObject({
      role: 'status',
      'aria-live': 'polite',
      children: t.favorites.empty,
    });
    expect(buttons()).toHaveLength(1);
    const catalog = buttons()[0]!;
    expect(catalog.label).toBe(t.catalog.title);
    catalog.onPress();
    catalog.onPress();
    expect(open).toHaveBeenCalledTimes(1);
  },
);

it('wraps a long unbroken heading and labels each action, including paused salons', () => {
  const paused = { ...salon, slug: 'b', name: 'B', bookable: false };
  act(() => root.render(h(FavoritesView, { ...favorites, items: [salon, salon, paused] })));
  const heading = mockText.mock.calls.find(([p]) => p.children === longName)![0];
  expect(heading).toMatchObject({ role: 'heading', style: { overflowWrap: 'anywhere' } });
  expect(heading.numberOfLines).toBeUndefined();
  expect(buttons().map((p) => p.a11yLabel)).toEqual([
    t.salon.book + ': ' + longName,
    t.favorites.open + ': ' + longName,
    t.favorites.remove + ': ' + longName,
    t.favorites.remove + ': B',
  ]);
  action(t.salon.book).onPress();
  action(t.favorites.open).onPress();
  expect(favorites.onBook).toHaveBeenCalledWith('a', longName);
  expect(favorites.onOpen).toHaveBeenCalledWith('a', longName);
});

it('locks both salons before rerender and releases actions when the salon stays on the list', async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  // On failure VisitsScreen handles the error and leaves the list unchanged.
  const onRemove = jest
    .fn<(slug: string) => Promise<void>>()
    .mockReturnValueOnce(pending)
    .mockResolvedValue(undefined);
  const items = [salon, { ...salon, slug: 'b', name: 'B' }];
  act(() => root.render(h(FavoritesView, { ...favorites, items, onRemove })));
  const first = action(t.favorites.remove);
  const second = action(t.favorites.remove, 'B');
  jest.mocked(Button).mockClear();
  act(() => {
    first.onPress();
    second.onPress();
  });
  expect(onRemove.mock.calls).toEqual([['a']]);
  expect(action(t.favorites.remove).busy).toBe(true);
  expect(action(t.favorites.remove, 'B').disabled).toBe(true);
  expect(action(t.salon.book, 'B').disabled).toBe(true);
  expect(action(t.favorites.open).disabled).toBe(true);
  jest.mocked(Button).mockClear();
  await act(async () => finish());
  expect(action(t.salon.book, 'B').disabled).toBe(false);
  expect(action(t.favorites.remove).busy).toBe(false);
  await act(async () => action(t.favorites.remove).onPress());
  expect(onRemove.mock.calls).toEqual([['a'], ['a']]);
});
