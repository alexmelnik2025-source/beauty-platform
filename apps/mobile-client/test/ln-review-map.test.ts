import {
  Children,
  isValidElement,
  createElement,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  Image,
  Pressable,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type DirectorySalon, type VisitReview } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ReviewCard } from '../src/ReviewCard';
import { SalonMap } from '../src/SalonMap';
import { Button, FieldInput } from '../src/ui';

vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState), useEffect: vi.fn(react.useEffect) };
});
vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    View: vi.fn((props) => createElement(web.View, props)),
    Image: vi.fn((props) => createElement(web.Image, props)),
    Pressable: vi.fn((props) => createElement(web.Pressable, props)),
  };
});
vi.mock('../src/ui', async (original) => {
  const ui = await original<typeof import('../src/ui')>();
  return { ...ui, Button: vi.fn(ui.Button), FieldInput: vi.fn(ui.FieldInput) };
});
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(element: ReactNode): string;
}>('react-dom/server');

const t = DICTIONARIES.en;
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

// Server rendering does not commit updates. Carry the screen's state into its next render,
// while nested controls render normally through react-native-web.
function screen(element: ReactNode, stateCount: number) {
  const state = new Map<number, unknown>();
  return () => {
    for (const control of [View, Image, Pressable, Button, FieldInput])
      vi.mocked(control).mockClear();
    for (let i = 0; i < stateCount; i++) {
      vi.mocked(useState).mockImplementationOnce((initial?: unknown) => {
        if (!state.has(i)) state.set(i, initial);
        return [
          state.get(i),
          (next: unknown) => state.set(i, typeof next === 'function' ? next(state.get(i)) : next),
        ];
      });
    }
    return renderToStaticMarkup(element);
  };
}
function button(label: string) {
  return vi.mocked(Button).mock.calls.find(([p]) => p.label === label)![0];
}
function press(label: string) {
  const control = vi.mocked(Pressable).mock.calls.find(([p]) => p.accessibilityLabel === label)![0];
  control.onPress!({} as GestureResponderEvent);
}
const star = (rating: number) => fill(t.review.outOf, { n: String(rating) });

it('ends an expired session when loading the review', async () => {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const onSessionEnded = vi.fn();
  vi.spyOn(api, 'visitReview').mockRejectedValue(new ApiError(401, 'Unauthorized'));
  vi.mocked(useEffect).mockImplementationOnce((load) => {
    load();
  });
  renderToStaticMarkup(
    createElement(ReviewCard, {
      api,
      visitId: 'visit',
      staffName: 'Anna',
      t,
      locale: 'en',
      onSessionEnded,
    }),
  );
  await vi.waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
});

it('offers a retry after a rate-limited review read', async () => {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi
    .spyOn(api, 'visitReview')
    .mockRejectedValueOnce(new ApiError(429, 'Too many requests'))
    .mockResolvedValue({ canReview: true, review: null, reviewUntil: null });
  const render = screen(
    createElement(ReviewCard, { api, visitId: 'visit', staffName: 'Anna', t, locale: 'en' }),
    10,
  );
  const loadReview = () => {
    vi.mocked(useEffect).mockImplementationOnce((load) => {
      load();
    });
    render();
  };
  loadReview();
  await vi.waitFor(() => expect(render()).toContain(t.error.tooMany));
  button(t.retry).onPress();
  loadReview();
  await vi.waitFor(() => expect(render()).toContain(t.review.send));
  expect(read).toHaveBeenCalledTimes(2);
});

async function openReview() {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const empty: VisitReview = { canReview: true, review: null, reviewUntil: null };
  vi.spyOn(api, 'visitReview').mockResolvedValue(empty);
  const write = vi.spyOn(api, 'writeReview').mockImplementation(async (_id, rating, text) => ({
    ...empty,
    review: { rating, text, reply: null, repliedAt: null, createdAt: '', updatedAt: '' },
  }));
  const render = screen(
    createElement(ReviewCard, { api, visitId: 'visit', staffName: 'Anna', t, locale: 'en' }),
    10,
  );
  vi.mocked(useEffect).mockImplementationOnce((load) => {
    load();
  });
  render();
  await vi.waitFor(() => expect(render()).toContain(t.review.send));
  return { render, write };
}

it('labels the rating and text field, announces each selected star and permits a rating alone', async () => {
  const { render, write } = await openReview();
  button(t.review.send).onPress();
  expect(render()).toContain(t.review.badRating);
  expect(write).not.toHaveBeenCalled();
  for (let n = 1; n <= 5; n++) {
    press(star(n));
    const html = render();
    expect(html).toContain(`aria-label="${t.review.rating}"`);
    expect(html).toContain(`aria-label="${t.review.text}"`);
    const radios = html.match(/<[^>]+role="radio"[^>]*>/g) ?? [];
    expect(radios).toHaveLength(5);
    radios.forEach((radio, i) => {
      expect(radio).toContain(`aria-label="${star(i + 1)}"`);
      expect(radio).toContain(`aria-checked="${i + 1 === n}"`);
    });
  }
  button(t.review.send).onPress();
  expect(write.mock.calls).toEqual([['visit', 5, '', undefined]]);
});

it('rejects overlong comments, sends once, and retries the same draft after a server error', async () => {
  const { render, write } = await openReview();
  const comment = 'x'.repeat(1000);
  press(star(3));
  vi.mocked(FieldInput).mock.lastCall![0].onChangeText!(comment + '!');
  render();
  button(t.review.send).onPress();
  expect(render()).toContain(t.review.badText);
  expect(write).not.toHaveBeenCalled();
  vi.mocked(FieldInput).mock.lastCall![0].onChangeText!(' ' + comment + ' ');
  render();
  let reject!: (error: Error) => void;
  write.mockReturnValueOnce(
    new Promise((_resolve, fail) => {
      reject = fail;
    }),
  );
  const send = button(t.review.send).onPress;
  send();
  send();
  expect(write).toHaveBeenCalledTimes(1);
  render();
  expect(button(t.review.send).busy).toBe(true);
  reject(new ApiError(500, 'server error'));
  await vi.waitFor(() => expect(render()).toContain(t.error.generic));
  expect(vi.mocked(FieldInput).mock.lastCall![0].value).toBe(' ' + comment + ' ');
  button(t.retry).onPress();
  expect(write.mock.calls).toEqual(Array(2).fill(['visit', 3, comment, undefined]));
  await vi.waitFor(() => expect(render()).toContain(t.review.thanks));
});

const salon: DirectorySalon = {
  slug: 'studio',
  name: 'Studio',
  latitude: 52.23,
  longitude: 21.01,
  distanceKm: null,
  addressLine: 'Jasna 1',
  city: 'Warszawa',
  postalCode: '00-001',
  state: null,
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  languages: [],
  priceFromGrosze: null,
  priceServiceName: null,
  staffSpeaking: null,
  specialties: [],
  photoUrl: null,
  rating: null,
  reviewCount: 0,
  todayHours: [],
};
function openMap(salons: DirectorySalon[]) {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const onOpen = vi.fn();
  const render = screen(
    createElement(SalonMap, { api, t, locale: 'en', salons, visible: true, languages: [], onOpen }),
    4,
  );
  render();
  const region = vi
    .mocked(View)
    .mock.calls.find(([p]) => p['aria-label'] === t.catalog.mapTitle)![0];
  region.onLayout!({ nativeEvent: { layout: { width: 320 } } } as LayoutChangeEvent);
  return { render, onOpen };
}
const marker = fill(t.catalog.marker, { name: salon.name });

it.each(['unavailable', 'denied'])('opens the marked salon with geolocation %s', (permission) => {
  const getCurrentPosition = vi.fn((_ok, fail) => fail({ code: 1 }));
  vi.stubGlobal(
    'navigator',
    permission === 'denied' ? { geolocation: { getCurrentPosition } } : {},
  );
  const { render, onOpen } = openMap([salon]);
  expect(render()).toContain(t.catalog.mapHint);
  press(marker);
  expect(render()).toContain(salon.addressLine);
  expect(button(t.salon.book).a11yLabel).toContain(salon.name);
  button(t.salon.book).onPress();
  expect(onOpen.mock.calls).toEqual([[salon]]);
  expect(getCurrentPosition).not.toHaveBeenCalled();
});

it('announces an empty directory without offering a marker or a booking', () => {
  const html = openMap([]).render();
  expect(html).toContain(t.catalog.mapEmpty);
  expect(html).toContain('role="status"');
  expect(html).not.toContain(t.catalog.mapHint);
  expect(vi.mocked(Button).mock.calls).toHaveLength(0);
});

it('retries failed tiles and ignores late errors from the discarded attempt', () => {
  const { render } = openMap([salon]);
  render();
  function tileKeys() {
    const map = vi.mocked(View).mock.calls.find(([p]) => p.testID === 'map-ground')![0];
    return Children.toArray(map.children)
      .filter(isValidElement)
      .filter((child) => child.type === Image)
      .map((child) => child.key);
  }
  const previous = tileKeys();
  expect(previous.length).toBeGreaterThan(0);
  const tile = vi.mocked(Image).mock.calls[0]![0];
  const fail = () =>
    tile.onError!({ nativeEvent: { error: 'offline' } } as Parameters<
      NonNullable<typeof tile.onError>
    >[0]);
  fail();
  expect(render()).toContain(t.catalog.mapOffline);
  button(t.retry).onPress();
  expect(render()).not.toContain(t.catalog.mapOffline);
  const current = tileKeys();
  expect(current).toHaveLength(previous.length);
  expect(current.every((key) => !previous.includes(key))).toBe(true);
  expect(vi.mocked(Image).mock.calls[0]![0].source).toEqual(tile.source);
  fail();
  expect(render()).not.toContain(t.catalog.mapOffline);
});
