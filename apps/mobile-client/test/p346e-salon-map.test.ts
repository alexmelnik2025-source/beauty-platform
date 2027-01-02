import { act, createElement, useEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type ViewProps,
} from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type DirectorySalon } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { SalonMap } from '../src/SalonMap';
import { Button, Pressable } from '../src/ui';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (s: unknown) => s },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: vi.fn(({ children }: ViewProps) => children),
  Image: () => null,
  Text: ({ children }: { children: ReactNode }) => {
    useEffect(() => {
      visibleText.add(children);
      return () => {
        visibleText.delete(children);
      };
    }, [children]);
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: vi.fn(({ children }: { children: ReactNode }) => children),
  Button: vi.fn(() => null),
}));

const visibleText = new Set<ReactNode>();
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
  vi.useFakeTimers({ now: new Date('2026-12-31T12:00:00Z') });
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
async function renderMap(salons: DirectorySalon[], visible = true) {
  await act(async () =>
    root.render(
      createElement(SalonMap, {
        ...props,
        salons,
        visible,
        languages: [],
      }),
    ),
  );
}

async function openMap(salons: DirectorySalon[]) {
  await renderMap(salons);
  const map = vi.mocked(View).mock.calls.find(([p]) => p.onLayout)![0];
  vi.mocked(Pressable).mockClear();
  await act(async () =>
    map.onLayout!({ nativeEvent: { layout: { width: 320 } } } as LayoutChangeEvent),
  );
}

function pins() {
  return vi
    .mocked(Pressable)
    .mock.calls.map(([p]) => p)
    .filter((p) => p.accessibilityState?.selected !== undefined);
}

async function selectPin() {
  await act(async () => pins()[0]!.onPress!({} as GestureResponderEvent));
}

const missing = { ...salon, name: 'Missing', slug: 'missing', latitude: null, longitude: null };
const invalid = { ...salon, name: 'Invalid', slug: 'invalid', longitude: 181 };

it('shows the empty map for a nonempty directory with no usable coordinates', async () => {
  await openMap([missing, invalid, { ...salon, latitude: Number.NaN }]);
  expect(visibleText).toContain(t.catalog.mapEmpty);
  expect(visibleText).not.toContain(t.catalog.mapHint);
  expect(pins()).toHaveLength(0);
  expect(Button).not.toHaveBeenCalled();
});

it('keeps the valid pin at zero coordinates and closes its card if one coordinate disappears', async () => {
  const origin = { ...salon, latitude: 0, longitude: 0 };
  const read = vi.spyOn(api, 'freeToday').mockResolvedValue({ date: '2026-12-31', staffIds: [] });
  await openMap([missing, origin, invalid]);
  expect(pins().map((p) => p.accessibilityLabel)).toEqual([
    fill(t.catalog.marker, { name: origin.name }),
  ]);
  await selectPin();
  expect(visibleText).toContain(origin.name);
  expect(read).toHaveBeenCalledWith(origin.slug, expect.anything());
  await renderMap([{ ...origin, longitude: null }]);
  expect(visibleText).not.toContain(origin.name);
  expect(visibleText).toContain(t.catalog.mapEmpty);
  await renderMap([origin]);
  expect(visibleText).toContain(t.catalog.mapHint);
  expect(read).toHaveBeenCalledTimes(1);
});

const free = '● ' + t.catalog.freeToday;
it('keeps booking usable after a failed availability read and recovers on reopening', async () => {
  vi.spyOn(api, 'freeToday')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ date: '2026-12-31', staffIds: ['a'] });
  await openMap([salon]);
  await selectPin();
  expect(visibleText).not.toContain(free);
  expect(visibleText).not.toContain(t.catalog.notFreeToday);
  vi.mocked(Button).mock.lastCall![0].onPress();
  expect(props.onOpen).toHaveBeenCalledWith(salon);
  await renderMap([salon], false);
  await renderMap([salon]);
  expect(visibleText).toContain(free);
});

it('ignores a late response for the same salon after hiding and reopening the map', async () => {
  let finish!: (response: Awaited<ReturnType<ClientApi['freeToday']>>) => void;
  const read = vi
    .spyOn(api, 'freeToday')
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({ date: '2026-12-31', staffIds: [] });
  await openMap([salon]);
  await selectPin();
  await renderMap([salon], false);
  expect(read.mock.calls[0]![1]?.signal?.aborted).toBe(true);
  await renderMap([salon]);
  expect(visibleText).toContain(t.catalog.notFreeToday);
  await act(async () => finish({ date: '2026-12-31', staffIds: ['a'] }));
  expect(visibleText).toContain(t.catalog.notFreeToday);
  expect(visibleText).not.toContain(free);
});
