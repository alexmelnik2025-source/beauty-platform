import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ClientApi, type PublicLocation, type ClientAppointment } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OpenBooking } from '../src/screens/OpenBooking';
import { PushVisit } from '../src/screens/PushVisit';
import { VisitScreen } from '../src/screens/VisitScreen';

import { HomeScreen } from '../src/screens/HomeScreen';
import { HomeSalonCard } from '../src/screens/home/HomeSalonCard';
import { homeWords } from '../src/screens/homeWords';
import { Button, ErrorText, LoadingCards, Pressable, Heading } from '../src/ui';
import { Text, ActivityIndicator } from 'react-native';
jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  StyleSheet: { create: (s: unknown) => s },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  ActivityIndicator: jest.fn(() => null),
  View: ({ children }: { children: ReactNode }) => children,
  Text: jest.fn(() => null),
}));
jest.mock('../src/screens/VisitScreen', () => ({ VisitScreen: jest.fn(() => null) }));
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: jest.fn(() => null),
  Heading: jest.fn(() => null),
  Button: jest.fn(() => null),
  LoadingCards: jest.fn(() => null),
  ErrorText: jest.fn(() => null),
}));

jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);
jest.mock('../src/screens/home/homePosition', () => ({ homePosition: async () => null }));
jest.mock('../src/screens/home/HomeIcon', () => ({ HomeIcon: () => null }));
jest.mock('../src/screens/home/HomeCategories', () => ({ HomeCategories: () => null }));
jest.mock('../src/screens/home/LocationPill', () => ({ LocationPill: () => null }));
jest.mock('../src/screens/home/HomeSalonCard', () => ({ HomeSalonCard: jest.fn(() => null) }));
let root: ReturnType<typeof createRoot>;
const transport = jest.fn<typeof fetch>();
const api = new ClientApi('', { get: async () => null, set: async () => {} }, transport);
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
afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const t = DICTIONARIES.pl;
const onSessionEnded = jest.fn<() => void>();
const onBack = jest.fn<() => void>();
const onLoaded = jest.fn<(salon: PublicLocation) => void>();
const push = (id = 'visit') =>
  act(async () =>
    root.render(
      createElement(PushVisit, {
        api,
        t,
        locale: 'pl',
        id,
        onSessionEnded,
        onBack,
        onBook: jest.fn(),
        onChanged: jest.fn(),
      }),
    ),
  );
const book = (onLoaded: (salon: PublicLocation) => void) =>
  act(async () =>
    root.render(
      createElement(OpenBooking, {
        api,
        t,
        slug: 'studio',
        name: '',
        onBack,
        onLoaded,
      }),
    ),
  );
const button = (label: string) =>
  jest.mocked(Button).mock.calls.findLast(([p]) => p.label === label)?.[0];
const visit = {
  id: 'visit',
  salon: { name: 'Studio', city: 'Warszawa', addressLine: 'Polna 1' },
  service: { name: 'Cut' },
  staff: { displayName: 'Anna' },
  coupons: [],
} as unknown as ClientAppointment;

type Page = Awaited<ReturnType<ClientApi['directory']>>;
const home = (visible = true) =>
  act(async () =>
    root.render(
      createElement(HomeScreen, {
        api,
        t,
        locale: 'pl',
        recent: [],
        active: true,
        visible,
        onSearch: jest.fn(),
        onOpen: jest.fn(),
        onClear: jest.fn(),
        onOpenNow: jest.fn(),
        onBestRated: jest.fn(),
      }),
    ),
  );
const statuses = () =>
  jest
    .mocked(Text)
    .mock.calls.map(([props]) => props)
    .filter((p) => p.role === 'status');
async function doubleRetry() {
  const retry = button(t.retry)!;
  await act(async () => {
    retry.onPress();
    retry.onPress();
  });
}

it('announces empty recommendations only on return and stacks search for large text', async () => {
  const pending = Promise.withResolvers<Page>();
  const read = jest.spyOn(api, 'directory').mockReturnValue(pending.promise);
  await home();
  expect(statuses().at(-1)).toMatchObject({ children: t.loading, 'aria-live': 'polite' });
  const search = jest
    .mocked(Pressable)
    .mock.calls.find(([p]) => p.accessibilityLabel === homeWords('pl').search);
  expect(search?.[0].style).toContainEqual(expect.objectContaining({ flexDirection: 'column' }));
  await home(false);
  await act(async () =>
    pending.resolve({
      items: [],
      openNowCount: 0,
      correctedQuery: null,
      page: 1,
      pageSize: 6,
      total: 0,
      pageCount: 0,
      languageCounts: {},
      specialtyCounts: {},
    }),
  );
  expect(statuses().at(-1)?.children).toBe(t.loading);
  await home();
  expect(statuses().at(-1)).toMatchObject({
    children: t.discovery.noRecommendations,
    'aria-live': 'polite',
  });
  expect(read).toHaveBeenCalledTimes(1);
  expect(HomeSalonCard).not.toHaveBeenCalled();
  expect(ErrorText).not.toHaveBeenCalled();
});

it('retries a missing directory once and keeps only usable recommendations', async () => {
  const studio = { slug: 'studio', name: 'Studio', city: 'Warszawa' };
  const read = jest
    .spyOn(api, 'directory')
    .mockResolvedValueOnce({} as Page)
    .mockResolvedValueOnce({
      items: [null, { slug: ' ' }, studio],
      openNowCount: 0,
      correctedQuery: null,
    } as unknown as Page);
  await home();
  expect(ErrorText).toHaveBeenCalled();
  expect(statuses().map((p) => p.children)).not.toContain(t.discovery.noRecommendations);
  await doubleRetry();
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.lastCall?.[1]).toMatchObject({ refresh: true });
  expect(jest.mocked(HomeSalonCard).mock.calls.map(([p]) => p.salon)).toEqual([studio]);
});

it('opens a notification while home loads and ignores both superseded responses', async () => {
  const directory = Promise.withResolvers<Page>();
  const first = Promise.withResolvers<ClientAppointment>();
  const read = jest.spyOn(api, 'directory').mockReturnValue(directory.promise);
  await home();
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const appointment = jest
    .spyOn(api, 'appointment')
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(visit);
  await push('old');
  await push('old');
  expect(read.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(appointment).toHaveBeenCalledTimes(1);
  expect(jest.mocked(LoadingCards).mock.lastCall?.[0].label).toBe(t.loading);
  expect(VisitScreen).not.toHaveBeenCalled();
  await push();
  expect(appointment.mock.calls[0]?.[1]?.aborted).toBe(true);
  expect(jest.mocked(VisitScreen).mock.lastCall?.[0].visit).toBe(visit);
  await act(async () => {
    directory.reject(new Error('offline'));
    first.resolve({ ...visit, id: 'old' });
  });
  expect(jest.mocked(VisitScreen).mock.calls.map(([p]) => p.visit.id)).toEqual(['visit']);
  expect(ErrorText).not.toHaveBeenCalled();
  expect(onSessionEnded).not.toHaveBeenCalled();
});

it.each([{ coupons: [null] }, { staff: { displayName: 42 } }, { service: {} }])(
  'recovers from incomplete visit %j on a double retry',
  async (partial) => {
    jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
    const read = jest
      .spyOn(api, 'appointment')
      .mockResolvedValueOnce({ ...visit, ...partial } as unknown as ClientAppointment)
      .mockResolvedValueOnce(visit);
    await push();
    expect(ErrorText).toHaveBeenCalled();
    expect(VisitScreen).not.toHaveBeenCalled();
    await doubleRetry();
    expect(read.mock.calls.map(([id]) => id)).toEqual(['visit', 'visit']);
    expect(jest.mocked(VisitScreen).mock.lastCall?.[0].visit).toBe(visit);
  },
);

it('shares a pending booking across a notification and returns it only to the current screen', async () => {
  const pending = Promise.withResolvers<PublicLocation>();
  const read = jest.spyOn(api, 'salon').mockReturnValue(pending.promise);
  const previous = jest.fn<() => void>();
  await book(previous);
  expect(jest.mocked(Heading).mock.lastCall?.[0].children).toBe(t.book.title);
  expect(jest.mocked(ActivityIndicator).mock.lastCall?.[0]).toMatchObject({
    accessibilityLabel: t.loading,
    accessibilityRole: 'progressbar',
    accessibilityState: { busy: true },
  });
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  jest.spyOn(api, 'appointment').mockResolvedValue(visit);
  await push();
  expect(jest.mocked(VisitScreen).mock.lastCall?.[0].visit).toBe(visit);
  await book(onLoaded);
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () =>
    pending.resolve({
      slug: 'studio',
      staff: [],
      services: [],
      categories: [],
    } as unknown as PublicLocation),
  );
  expect(previous).not.toHaveBeenCalled();
  expect(onLoaded).toHaveBeenCalledTimes(1);
  expect(onLoaded).toHaveBeenCalledWith(expect.objectContaining({ slug: 'studio' }));
});
