import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { View, type LayoutChangeEvent, type ViewProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type DirectorySalon } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { SalonMap } from '../src/SalonMap';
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
async function showMap(directionsOnly: boolean) {
  await act(async () =>
    root.render(
      createElement(SalonMap, {
        ...props,
        visible: true,
        salons: [salon],
        languages: directionsOnly ? [] : ['uk'],
        directionsOnly,
      }),
    ),
  );
  const map = vi.mocked(View).mock.calls.find(([p]) => p.onLayout)![0];
  await act(async () =>
    map.onLayout!({ nativeEvent: { layout: { width: 320 } } } as LayoutChangeEvent),
  );
  return vi
    .mocked(Pressable)
    .mock.calls.find(([p]) => p.accessibilityLabel?.includes(salon.name))![0];
}
it('names the language and visible staff count on the marker', async () => {
  expect((await showMap(false)).accessibilityLabel).toContain('Specialists speaking Ukrainian: 2');
});
it('announces directions without a toggle state on a detail map', async () => {
  const pin = await showMap(true);
  expect(pin.accessibilityRole).toBe('link');
  expect(pin.accessibilityLabel).toContain(t.salon.directions);
  expect(Reflect.get(pin, 'aria-pressed')).toBeUndefined();
  expect(pin.accessibilityState?.selected).toBeUndefined();
});
it('reads nearby details with hints disabled and updates at Warsaw closing time', async () => {
  vi.setSystemTime(new Date('2026-12-27T09:59:59Z'));
  vi.spyOn(api, 'directory').mockResolvedValue({ items: [salon] } as Awaited<
    ReturnType<ClientApi['directory']>
  >);
  await act(async () => root.render(createElement(NearbySalons, { ...props, slug: 'other' })));
  const label = () => vi.mocked(Pressable).mock.lastCall![0].accessibilityLabel;
  expect(label()).toContain('Open · until 11:00');
  expect(label()).toContain('Jasna 1');
  expect(label()).toContain('4.5 out of 5');
  expect(label()).toContain('12');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(label()).toContain(t.salon.closedNow);
  expect(label()).not.toContain('11:00');
});
