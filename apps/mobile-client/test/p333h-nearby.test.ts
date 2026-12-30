import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ViewProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type DirectorySalon } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { Text } from 'react-native';
import { SalonTierRow } from '../src/screens/SalonTierRow';
import { NearbySalons } from '../src/screens/NearbySalons';
import { Pressable, Card, ErrorText } from '../src/ui';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (s: unknown) => s },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: vi.fn(({ children }: ViewProps) => children),
  Image: () => null,
  Text: vi.fn(() => null),
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: vi.fn(({ children }: { children: ReactNode }) => children),
  Pressable: vi.fn(({ children }: { children: ReactNode }) => children),
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
}));

const t = DICTIONARIES.en;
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
type Result = Awaited<ReturnType<ClientApi['directory']>>;
const list = (...items: Partial<DirectorySalon>[]) => ({ items }) as Result;
const studio = { name: 'Studio', slug: 'studio', distanceKm: 2 };
const show = async () =>
  act(async () => root.render(createElement(NearbySalons, { ...props, slug: 'current' })));

const link = () => vi.mocked(Pressable).mock.lastCall![0];
function doubleTap() {
  const press = link().onPress!;
  press({} as never);
  press({} as never);
}

it('uses salon distance without device location and opens once on a double tap', async () => {
  vi.stubGlobal('navigator', {});
  const directory = vi
    .spyOn(api, 'directory')
    .mockResolvedValue(list({ name: 'Unknown', slug: 'unknown', distanceKm: null }, studio));
  await show();
  expect(directory).toHaveBeenCalledWith({ nearSalon: 'current', pageSize: 3 }, expect.anything());
  expect(Pressable).toHaveBeenCalledTimes(1);
  expect(link().accessibilityLabel).toContain(studio.name);
  doubleTap();
  expect(props.onOpen).toHaveBeenCalledExactlyOnceWith(studio);
});

it.each([{}, { items: null }, { items: [null, { ...studio, distanceKm: null }] }])(
  'hides unusable neighbours %j',
  async (response) => {
    vi.spyOn(api, 'directory').mockResolvedValue(response as Result);
    await show();
    expect(Card).not.toHaveBeenCalled();
    expect(ErrorText).not.toHaveBeenCalled();
  },
);

it('keeps usable address parts when a postal code is malformed', async () => {
  vi.spyOn(api, 'directory').mockResolvedValue(
    list({ ...studio, postalCode: 123 as unknown as string, city: 'Warszawa' }),
  );
  await show();
  expect(link().accessibilityLabel).toContain('Warszawa');
});

it('omits incomplete prices and invalid review counts from the spoken description', async () => {
  vi.spyOn(api, 'directory').mockResolvedValue(
    list({ ...studio, priceFromGrosze: 100, rating: 4, reviewCount: -1 }),
  );
  await show();
  expect(link().accessibilityLabel).not.toContain('—');
  expect(link().accessibilityLabel).not.toContain(t.salonReviews.title);
});

it('keeps a valid shift beside a truncated shift until local midnight', async () => {
  vi.setSystemTime(new Date('2026-12-31T22:59:59Z'));
  vi.spyOn(api, 'directory').mockResolvedValue(
    list({
      ...studio,
      timezone: 'Europe/Warsaw',
      todayHours: [
        { start: '22:00', end: '24:00' },
        { start: '09:00', end: '' },
      ],
    }),
  );
  await show();
  expect(link().accessibilityLabel).toContain(t.salon.openUntilMidnight);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(link().accessibilityLabel).not.toContain(t.salon.openUntilMidnight);
});

it('expires shared hours independently in each salon time zone', async () => {
  vi.setSystemTime(new Date('2026-12-31T14:59:59Z'));
  const todayHours = [{ start: '00:00', end: '24:00' }];
  vi.spyOn(api, 'directory').mockResolvedValue(
    list(
      { ...studio, timezone: 'Asia/Tokyo', todayHours },
      { ...studio, slug: 'second', name: 'Second', timezone: 'Europe/Warsaw', todayHours },
    ),
  );
  await show();
  vi.mocked(Pressable).mockClear();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  const labels = vi.mocked(Pressable).mock.calls.map(([p]) => p.accessibilityLabel);
  expect(labels[0]).toContain(studio.name);
  expect(labels[0]).not.toContain(t.salon.openUntilMidnight);
  expect(labels[1]).toContain(t.salon.openUntilMidnight);
});

type Loyalty = Awaited<ReturnType<ClientApi['loyalty']>>;
const card = {
  enabled: true,
  bookingSlug: 'current',
  tier: { current: { name: 'Gold' }, next: null },
};
const onPress = vi.fn();
const showTier = () =>
  act(async () =>
    root.render(createElement(SalonTierRow, { ...props, slug: 'current', large: true, onPress })),
  );

it('finds the tier after an incomplete record and keeps its description scalable', async () => {
  vi.spyOn(api, 'loyalty').mockResolvedValue({ items: [null, card] } as unknown as Loyalty);
  await showTier();
  expect(link().accessibilityLabel).toContain('Gold');
  expect(link().accessibilityHint).toContain(t.bonuses.tierTop);
  for (const [text] of vi.mocked(Text).mock.calls) {
    expect(text.numberOfLines).toBeUndefined();
    expect(text.allowFontScaling).not.toBe(false);
  }
});

it('opens bonuses only once on a double tap', async () => {
  vi.spyOn(api, 'loyalty').mockResolvedValue({ items: [card] } as Loyalty);
  await showTier();
  doubleTap();
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('ignores both responses after leaving the salon', async () => {
  const directory = Promise.withResolvers<Result>();
  const loyalty = Promise.withResolvers<Loyalty>();
  const request = vi.spyOn(api, 'directory').mockReturnValue(directory.promise);
  vi.spyOn(api, 'loyalty').mockReturnValue(loyalty.promise);
  await show();
  await showTier();
  await act(async () => root.render(null));
  expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  await act(async () => {
    directory.resolve(list(studio));
    loyalty.resolve({ items: [card] } as Loyalty);
  });
  expect(Pressable).not.toHaveBeenCalled();
});

it('does not coerce a malformed time zone into a confirmed day off', async () => {
  vi.spyOn(api, 'directory').mockResolvedValue(
    list({ ...studio, timezone: ['UTC'] as unknown as string, todayHours: [] }),
  );
  await show();
  expect(link().accessibilityLabel).not.toContain(t.salon.closedNow);
});
