import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ViewProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type DirectorySalon } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { DiscountedTime } from '../src/screens/DiscountedTime';
import { NearbySalons } from '../src/screens/NearbySalons';
import { Pressable } from '../src/ui';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (s: unknown) => s },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: vi.fn(({ children }: ViewProps) => children),
  Image: () => null,
  Text: () => null,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: vi.fn(({ children }: { children: ReactNode }) => children),
  Button: () => null,
}));

const t = DICTIONARIES.en;
const salon: DirectorySalon = {
  slug: 'studio',
  name: 'Studio',
  latitude: 52.23,
  longitude: 21.01,
  distanceKm: 1,
  addressLine: 'Jasna 1',
  city: 'Warszawa',
  postalCode: '00-001',
  state: null,
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  languages: [],
  priceFromGrosze: null,
  priceServiceName: null,
  staffSpeaking: 2,
  specialties: [],
  photoUrl: null,
  rating: 4.5,
  reviewCount: 12,
  todayHours: [{ start: '10:00', end: '11:00' }],
};
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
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
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
const props = { api, t, locale: 'en' as const, onOpen: vi.fn() };
async function show(items: Partial<DirectorySalon>[]) {
  vi.spyOn(api, 'directory').mockResolvedValue({ items } as Awaited<
    ReturnType<ClientApi['directory']>
  >);
  await act(async () => root.render(createElement(NearbySalons, { ...props, slug: 'other' })));
}
const label = () => vi.mocked(Pressable).mock.lastCall![0].accessibilityLabel;

it('does not announce a closure when hours are missing', async () => {
  await show([{ ...salon, todayHours: undefined }]);
  expect(label()).toContain(salon.name);
  expect(label()).not.toContain(t.salon.closedNow);
});
it('keeps the link usable when the directory sends an unknown time zone', async () => {
  await show([{ ...salon, timezone: 'Europe/Unknown' }]);
  expect(label()).toContain(salon.name);
  expect(label()).not.toContain(t.salon.closedNow);
});
it('omits a missing score even with reviews', async () => {
  await show([{ ...salon, rating: undefined }]);
  expect(label()).not.toContain('NaN');
});
it('distinguishes an explicit day off from missing hours and drops it at local midnight', async () => {
  vi.setSystemTime(new Date('2026-12-31T22:59:59Z'));
  await show([{ ...salon, todayHours: [] }]);
  expect(label()).toContain(t.salon.closedNow);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(label()).not.toContain(t.salon.closedNow);
});
it('hides an empty list', async () => {
  await show([]);
  expect(Pressable).not.toHaveBeenCalled();
});
it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'reads midnight and discount in %s without an absent list price',
  async (locale) => {
    const labels = DICTIONARIES[locale].visit;
    await act(async () =>
      root.render(
        createElement(DiscountedTime, {
          time: '00:00',
          percent: 22,
          labels,
          disabled: false,
          onPress: vi.fn(),
        }),
      ),
    );
    expect(label()).toBe(`00:00 · ${labels.discount} −22%`);
  },
);

it('does not infer a day off from a truncated opening interval', async () => {
  await show([{ ...salon, todayHours: [{ start: '09:00', end: '' }] }]);
  expect(label()).not.toContain(t.salon.closedNow);
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'reads review counts as a localized label in %s',
  async (locale) => {
    const words = DICTIONARIES[locale];
    const directory = vi.spyOn(api, 'directory');
    for (const reviewCount of [0, 1, 2, 5, 11, 12, 13, 14, 22]) {
      directory.mockResolvedValue({ items: [{ ...salon, reviewCount }] } as Awaited<
        ReturnType<ClientApi['directory']>
      >);
      await act(async () =>
        root.render(
          createElement(NearbySalons, { ...props, locale, t: words, slug: String(reviewCount) }),
        ),
      );
      if (reviewCount) expect(label()).toContain(`${words.salonReviews.title}: ${reviewCount}`);
      else expect(label()).not.toContain(words.salonReviews.title);
    }
  },
);
