import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, ClientApi, type InvibWork } from '../src/api';
import { pl } from '../src/locales/pl';
import { searchWords } from '../src/locales/searchWords';
import { ExampleCard } from '../src/screens/invib/ExampleCard';
import { InvibScreen } from '../src/screens/invib/InvibScreen';
import { invibWords } from '../src/screens/invib/invibWords';
import { masonry, near } from '../src/screens/invib/masonry';
import { WorkScreen } from '../src/screens/invib/WorkScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  onLayout?: (event: object) => void;
  style?: unknown;
};
const mounted = new Set<Control>();
function MockView(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'ios', select: (options: { ios: unknown }) => options.ios },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  View: MockView,
  ScrollView: MockView,
  Modal: MockView,
  KeyboardAvoidingView: MockView,
  Pressable: MockView,
  Text: MockView,
  TextInput: MockView,
  Image: () => null,
  ActivityIndicator: () => null,
}));
jest.mock('expo-secure-store', () => ({}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const w = invibWords.pl;
const shown = (text: string) => [...mounted].some((p) => p.children === text);
const buttons = (label: string) =>
  [...mounted].filter((p) => p.onPress && p.accessibilityLabel === label);
async function press(label: string) {
  expect(buttons(label)).toHaveLength(1);
  await act(async () => buttons(label)[0]!.onPress!());
}
const reading = {
  words: searchWords.pl,
  locale: 'pl' as const,
  timeZone: 'Europe/Warsaw',
  today: '2027-01-02',
};
const photo = (id: string) => ({
  id,
  smallUrl: `/v1/public/photos/${id}?copy=small`,
  width: 800,
  height: 1000,
});

it('puts every next photo under the shorter column and draws only the near ones', () => {
  const { placed, column, height } = masonry(
    [
      { width: 100, height: 150 },
      { width: 100, height: 100 },
      { width: 100, height: 100 },
      { width: 100, height: 900 },
      { width: 0, height: 0 },
    ],
    208,
    8,
  );
  expect(column).toBe(100);
  expect(placed.map(({ left, top, height: h }) => [left, top, h])).toEqual([
    [0, 0, 150],
    [108, 0, 100],
    [108, 108, 100],
    [0, 158, 160],
    [108, 216, 100],
  ]);
  expect(height).toBe(318);
  expect(near(placed, 1000, 200)).toEqual([]);
  expect(near(placed, 0, 200)).toHaveLength(5);
});

it('has every text in every language', () => {
  for (const words of Object.values(invibWords)) {
    for (const text of Object.values(words)) expect(text.trim()).not.toBe('');
    expect(words.others).toContain('{name}');
    expect(words.seen).toContain('{name}');
  }
});

it('shows photos only, finds by a haircut of the list and opens a work', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => undefined });
  const feed = jest
    .spyOn(api, 'invibFeed')
    .mockResolvedValue({ items: [photo('a'), photo('b')], next: null });
  jest
    .spyOn(api, 'invibStyles')
    .mockResolvedValue({ styles: [{ key: 'taper_fade', name: 'Taper fade' }] });
  const onOpen = jest.fn();
  const onView = jest.fn();
  jest.useFakeTimers();
  await act(async () =>
    root.render(
      createElement(InvibScreen, { api, t: pl, reading, onBack: jest.fn(), onOpen, onView }),
    ),
  );
  const screen = [...mounted].filter((p) => p.onLayout).at(-1)!;
  await act(async () =>
    screen.onLayout!({ nativeEvent: { layout: { width: 320, height: 600, x: 0, y: 0 } } }),
  );
  // The client's place is not asked for, and nothing about it is sent.
  expect(feed.mock.calls[0]![0]).toEqual({ cursor: undefined });
  await press('InVib 2');
  expect(onOpen).toHaveBeenCalledWith('b', null);

  const field = [...mounted].find((p) => p.onChangeText)!;
  expect(field.accessibilityLabel).toBe(w.search);
  await act(async () => field.onChangeText!('taper'));
  await act(async () => jest.advanceTimersByTimeAsync(300));
  await press('Taper fade');
  expect(feed.mock.lastCall![0]).toEqual({ style: 'taper_fade', cursor: undefined });
  expect(buttons('Taper fade 1')).toHaveLength(1);
  await press(pl.catalog.viewMap);
  expect(onView).toHaveBeenCalledWith('map');
  jest.useRealTimers();
});

const work: InvibWork = {
  ...photo('a'),
  photoId: 'photo-a',
  url: '/v1/public/photos/photo-a',
  beforeUrl: null,
  style: { key: 'taper_fade', name: 'Taper fade' },
  traits: [],
  service: { id: 'cut', name: 'Strzyżenie', durationMinutes: 60, priceGrosze: 15000 },
  specialist: {
    id: 'nazar',
    handle: 'nazar',
    name: 'Nazar',
    photoUrl: null,
    rating: 4.9,
    reviewCount: 124,
  },
  salon: {
    slug: 'gestalt',
    name: 'GESTALT',
    city: 'Warszawa',
    currency: 'PLN',
    timezone: 'Europe/Warsaw',
    distanceKm: 1.2,
  },
  others: [photo('c')],
  similar: [{ ...photo('d'), specialistName: 'Ilian', priceGrosze: 12000, currency: 'PLN' }],
};
const openWork = async (api: ClientApi, handlers: object = {}) => {
  const all = { onBack: jest.fn(), onWork: jest.fn(), onSalon: jest.fn(), onBook: jest.fn() };
  await act(async () =>
    root.render(
      createElement(WorkScreen, {
        api,
        t: pl,
        locale: 'pl',
        id: 'a',
        place: null,
        ...all,
        ...handlers,
      }),
    ),
  );
  return all;
};

it('a work books its own service with its author, at a time or without one', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => undefined });
  jest.spyOn(api, 'invibWork').mockResolvedValue(work);
  const slot = {
    start: '2099-01-02T12:00:00Z',
    date: '2099-01-02',
    time: '13:00',
    staffIds: ['nazar'],
  };
  jest.spyOn(api, 'availability').mockResolvedValue({
    slots: [slot],
  } as Awaited<ReturnType<ClientApi['availability']>>);
  const { onBook, onWork } = await openWork(api);
  expect(shown('Taper fade')).toBe(true);
  expect(shown('Inne prace: Nazar')).toBe(true);
  const chip = [...mounted].filter((p) => p.onPress && p.accessibilityLabel?.endsWith('13:00'));
  expect(chip).toHaveLength(1);
  await act(async () => chip[0]!.onPress!());
  const example = {
    id: 'a',
    smallUrl: work.smallUrl,
    staffId: 'nazar',
    specialistName: 'Nazar',
  };
  expect(onBook).toHaveBeenLastCalledWith(work.salon, {
    serviceId: 'cut',
    staffId: 'nazar',
    at: slot,
    holdForGuest: true,
    invibWork: example,
  });
  await press('Ilian, 120\u00a0zł');
  expect(onWork).toHaveBeenCalledWith('d');
});

it('says so when the client of a work took the consent back', async () => {
  const api = new ClientApi('', { get: async () => null, set: async () => undefined });
  jest.spyOn(api, 'invibWork').mockRejectedValue(new ApiError(404, 'Not found'));
  await openWork(api);
  expect(shown(w.gone)).toBe(true);
});

it('the card of the summary names who will see the photo and can be left out', async () => {
  const onRemove = jest.fn();
  await act(async () =>
    root.render(
      createElement(ExampleCard, {
        work: { id: 'a', smallUrl: '/x', staffId: 'nazar', specialistName: 'Nazar' },
        locale: 'pl',
        remove: pl.catalog.clearLanguages,
        busy: false,
        onRemove,
      }),
    ),
  );
  expect(shown('Nazar zobaczy to zdjęcie przy wizycie.')).toBe(true);
  await press(`${pl.catalog.clearLanguages}: ${w.like}`);
  expect(onRemove).toHaveBeenCalled();
});

it('sends the work with the booking, once per hold', async () => {
  const fetchFn = jest.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
  const api = new ClientApi(
    '',
    { get: async () => 'token', set: async () => undefined },
    fetchFn as never,
  );
  await api.restore();
  const hold = { holdId: 'h', holdToken: 't' } as Parameters<
    ClientApi['confirmBookingSignedIn']
  >[0];
  const contact = { name: 'Anna', phone: '+48500100200', acceptTerms: true as const };
  const args = [undefined, false, undefined, undefined, undefined, 'a'] as const;
  await api.confirmBookingSignedIn(hold, contact as never, 'pl', ...args).catch(() => undefined);
  const call = fetchFn.mock.calls.find(([url]) => String(url).endsWith('/holds/h/confirm'));
  expect(JSON.parse(String(call![1]!.body))).toMatchObject({ invibWorkId: 'a' });
});
