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
import { DICTIONARIES } from '../src/i18n';
import { SalonMap } from '../src/SalonMap';
import { Pressable } from '../src/ui';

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
  Button: () => null,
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
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-28T22:59:59Z'));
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
async function selectSalon(item = salon) {
  await act(async () =>
    root.render(
      createElement(SalonMap, {
        ...props,
        visible: true,
        salons: [item],
        languages: [],
      }),
    ),
  );
  const map = vi.mocked(View).mock.calls.find(([p]) => p.onLayout)![0];
  await act(async () =>
    map.onLayout!({ nativeEvent: { layout: { width: 320 } } } as LayoutChangeEvent),
  );
  const pin = vi
    .mocked(Pressable)
    .mock.calls.find(([p]) => p.accessibilityLabel?.includes(item.name))![0];
  await act(async () => pin.onPress!({} as GestureResponderEvent));
}

it('refreshes availability at Warsaw midnight while the UTC day stays the same', async () => {
  const read = vi
    .spyOn(api, 'freeToday')
    .mockResolvedValueOnce({ date: '2026-12-28', staffIds: ['a'] })
    .mockResolvedValueOnce({ date: '2026-12-29', staffIds: [] });
  await selectSalon();
  expect(visibleText).toContain('● ' + t.catalog.freeToday);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(visibleText).not.toContain('● ' + t.catalog.freeToday);
  expect(visibleText).toContain(t.catalog.notFreeToday);
  expect(read).toHaveBeenCalledTimes(2);
});

it.each([
  { date: '2026-12-27', staffIds: ['a'] },
  { date: '2026-12-28', staffIds: [' '] },
  { date: '2026-12-28', staffIds: 'unknown' },
])('does not advertise availability for %j', async (response) => {
  vi.spyOn(api, 'freeToday').mockResolvedValue(
    response as Awaited<ReturnType<ClientApi['freeToday']>>,
  );
  await selectSalon();
  expect(visibleText).not.toContain('● ' + t.catalog.freeToday);
  expect(visibleText).not.toContain(t.catalog.notFreeToday);
});

it.each(['priceFromGrosze', 'currency'])(
  'omits the starting price when the directory omits %s',
  async (field) => {
    vi.spyOn(api, 'freeToday').mockRejectedValue(new Error('offline'));
    const incomplete = { ...salon, priceFromGrosze: 2500 };
    Reflect.deleteProperty(incomplete, field);
    await selectSalon(incomplete);
    expect([...visibleText].join(' ')).not.toContain('—');
  },
);

it('bypasses a cached previous day once and shows the fresh result', async () => {
  const read = vi
    .spyOn(api, 'freeToday')
    .mockResolvedValueOnce({ date: '2026-12-27', staffIds: [] })
    .mockResolvedValueOnce({ date: '2026-12-28', staffIds: ['a'] });
  await selectSalon();
  expect(read).toHaveBeenLastCalledWith(salon.slug, expect.objectContaining({ refresh: true }));
  expect(visibleText).toContain('● ' + t.catalog.freeToday);
});

it('keeps the card usable without guessing the day for an invalid time zone', async () => {
  const read = vi
    .spyOn(api, 'freeToday')
    .mockResolvedValue({ date: '2026-12-28', staffIds: ['a'] });
  await selectSalon({ ...salon, timezone: 'Europe/Unknown' });
  expect(visibleText).toContain(salon.name);
  expect(read).not.toHaveBeenCalled();
});
