import { act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Image, Text, View } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DirectorySalon } from '../src/api';
import { API_URL } from '../src/config';
import { ru } from '../src/locales/ru';
import { HomeSalonCard } from '../src/screens/home/HomeSalonCard';
import { Pressable } from '../src/ui';
import { addressText, directionsUrl, openStatus, openStatusText, salonNow } from '../src/salon';

vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale }),
  Image: vi.fn(() => null),
  Text: vi.fn(() => null),
  View: vi.fn(({ children }: { children: ReactNode }) => children),
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: vi.fn(({ children }: { children: ReactNode }) => children),
}));

const salon = { name: 'Łódź & Co '.repeat(24) + '#1', slug: 'studio' };
const onOpen = vi.fn();
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.clearAllMocks();
  fontScale = 1;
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
  vi.unstubAllGlobals();
});

let fontScale = 1;
const blankAddress = { addressLine: '  ', city: '', postalCode: ' ' };

function render(photoUrl: string) {
  vi.clearAllMocks();
  const details = { ...salon, ...blankAddress, photoUrl } as DirectorySalon;
  act(() =>
    root.render(
      h(HomeSalonCard, {
        salon,
        details,
        variant: 'recent',
        locale: 'ru',
        t: ru,
        onOpen,
      }),
    ),
  );
}

it('expands a recent card at 320px when text grows to 200% without a photo or address', () => {
  render('');
  expect(vi.mocked(View).mock.calls[0]![0].style).toMatchObject({ width: 184 });
  fontScale = 2;
  render(' ');
  expect(vi.mocked(View).mock.calls[0]![0].style).toMatchObject({ width: 280 });
  expect(Image).not.toHaveBeenCalled();
  const texts = vi.mocked(Text).mock.calls.map(([p]) => p);
  expect(texts.map((p) => p.children)).toEqual([salon.name, salon.name]);
  for (const text of texts) expect(text.numberOfLines).toBeUndefined();
  const card = vi.mocked(Pressable).mock.lastCall![0];
  expect(card.accessibilityLabel).toBe(salon.name);
  expect(card.accessibilityHint).toBe('');
  expect(card).toMatchObject({ 'aria-describedby': undefined });
});

it('retries the same photo after it is withdrawn and restored, ignoring the first request’s late error', () => {
  fontScale = 2;
  render('/cover.jpg');
  const first = vi.mocked(Image).mock.lastCall![0];
  vi.clearAllMocks();
  act(() => first.onError!({} as never));
  expect(vi.mocked(Text).mock.calls.map(([p]) => p.children)).toEqual([salon.name]);
  render('');
  expect(Image).not.toHaveBeenCalled();
  render('/cover.jpg');
  expect(vi.mocked(Image).mock.lastCall![0].source).toEqual({ uri: API_URL + '/cover.jpg' });
  act(() => first.onError!({} as never));
  expect(vi.mocked(Text).mock.calls.map(([p]) => p.children)).toEqual([salon.name]);
  vi.mocked(Pressable).mock.lastCall![0].onPress!({} as never);
  expect(onOpen).toHaveBeenCalledWith(salon);
});

it.each([
  ['ios', 'daddr'],
  ['android', 'destination'],
])('uses only the full name for directions without an address on %s', (platform, key) => {
  expect(addressText(blankAddress)).toBe('');
  const url = new URL(directionsUrl({ ...salon, ...blankAddress }, platform));
  expect(url.searchParams.get(key)).toBe(salon.name);
});

it('honours a New Year’s Eve closure until local midnight and then uses the earliest Saturday shift', () => {
  const early = { start: '00:00', end: '02:00' };
  const late = { start: '18:00', end: '24:00' };
  const schedule = {
    openingHours: [
      { weekday: 5, intervals: [late] },
      { weekday: 6, intervals: [late, early] },
    ],
    todayHours: { date: '2021-12-31', intervals: [] },
  };
  const statusAt = (utc: string) =>
    openStatus(schedule, salonNow(Date.parse(utc), 'Europe/Warsaw'));
  const closed = statusAt('2021-12-31T22:59Z');
  expect(closed).toEqual({ kind: 'opensLater', weekday: 6, inDays: 1, at: '00:00' });
  expect(openStatusText(closed, ru.salon, 'ru')).toContain(ru.salon.tomorrow);
  expect(statusAt('2021-12-31T23:00Z')).toEqual({ kind: 'open', until: '02:00' });
});
