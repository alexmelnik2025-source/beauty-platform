import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { requestForegroundPermissionsAsync, getCurrentPositionAsync } from 'expo-location';
import App from '../src/App';
import { DICTIONARIES, LANGUAGE_NAMES } from '../src/i18n';
import { HomeScreen } from '../src/screens/HomeScreen';
import { SalonScreen } from '../src/screens/SalonScreen';
import { BookingDone } from '../src/screens/booking/BookingDone';
import type { PublicLocation } from '../src/api';

type Control = {
  label?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  disabled?: boolean;
  onPress?: () => void;
  onChangeText?: (value: string) => void;
  onSubmitEditing?: () => void;
};
const mounted = new Set<Control>();
function MockControl(props: Control) {
  useEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return null;
}
function MockView({ children }: { children?: ReactNode }) {
  return children;
}
function control(key: string | RegExp) {
  const matches = [...mounted].filter((c) =>
    [c.label, c.accessibilityLabel, c.testID].some(
      (v) => typeof v === 'string' && (typeof key === 'string' ? v === key : key.test(v)),
    ),
  );
  if (matches.length !== 1)
    throw new Error(
      `Expected one ${key}, found ${matches.length}: ${[...mounted].map((c) => c.label ?? c.accessibilityLabel)}`,
    );
  return matches[0]!;
}
async function press(key: string | RegExp) {
  const c = control(key);
  expect(c.disabled).not.toBe(true);
  await act(async () => c.onPress!());
}
async function enter(label: string, value: string) {
  await act(async () => control(label).onChangeText!(value));
}

jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(async () => ({ granted: false })),
  getCurrentPositionAsync: jest.fn(),
}));
jest.mock('../src/clientLocation', () => jest.requireActual('../src/clientLocation.native'));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('../src/push', () => ({ useClientPush: () => {} }));
jest.mock('expo-secure-store', () => ({ getItem: () => null }));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Linking: { getInitialURL: async () => null, addEventListener: () => ({ remove: () => {} }) },
  AccessibilityInfo: { announceForAccessibility: () => {} },
  View: MockView,
  ScrollView: MockView,
  Text: () => null,
  ActivityIndicator: () => null,
  TextInput: MockControl,
  Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) =>
    visible ? children : null,
  FlatList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListFooterComponent,
  }: {
    data: unknown[];
    renderItem: (row: { item: unknown }) => ReactNode;
    ListHeaderComponent: ReactNode;
    ListFooterComponent: ReactNode;
  }) =>
    createElement(
      MockView,
      {},
      ListHeaderComponent,
      ...data.map((item) => renderItem({ item })),
      ListFooterComponent,
    ),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaInsetsContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  SafeAreaProvider: MockView,
  SafeAreaView: MockView,
}));
const mockSaved: string[] = [];
jest.mock('../src/storage', () => ({
  tokenStore: { get: async () => null, set: async (token: string) => void mockSaved.push(token) },
  recentSalonsStore: { get: async () => [] },
  searchHistoryStore: {
    get: async () => [],
    set: async () => undefined,
    clear: async () => undefined,
  },
  catalogLanguagesStore: { get: async () => [] },
  bookingRulesStore: { accepted: async () => false, remember: async () => {} },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: MockControl,
  Chip: MockControl,
  Pressable: MockControl,
  FieldInput: MockControl,
  Card: MockView,
  ErrorText: () => null,
  LoadingCards: () => null,
  Heading: () => null,
  MarketRootContext: jest.requireActual<typeof import('react')>('react').createContext(null),
}));
jest.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: MockView,
  useKeyboardFooter: () => ({ inset: 0 }),
}));
jest.mock('../src/ClientTabPager', () => ({
  ClientTabPager: ({
    selected,
    children,
  }: {
    selected: string;
    children: Record<string, ReactNode>;
  }) => children[selected],
}));
jest.mock('../src/TabBarLens', () => ({ TabIcon: () => null }));
jest.mock('../src/TabBar', () => ({ TabBar: () => null }));
jest.mock('../src/screens/ProfileEmpty', () => ({
  ProfileCatalogContext: jest.requireActual<typeof import('react')>('react').createContext(null),
}));
jest.mock('../src/screens/HomeScreen', () => ({ HomeScreen: jest.fn(() => null) }));
jest.mock('../src/screens/SalonScreen', () => ({ SalonScreen: jest.fn(() => null) }));
jest.mock('../src/screens/VisitsScreen', () => ({ VisitsScreen: () => null }));
jest.mock('../src/screens/PushVisit', () => ({ PushVisit: () => null }));
jest.mock('../src/screens/ShopScreen', () => ({ ShopScreen: () => null }));
jest.mock('../src/screens/OpenBooking', () => ({ OpenBooking: () => null }));
jest.mock('../src/SalonMap', () => ({}));
jest.mock('../src/screens/search/OfferMap', () => ({}));
jest.mock('../src/OpenNow', () => ({ OpenNow: () => null, SalonRating: () => null }));
jest.mock('../src/SalonPhotos', () => ({ StaffPortfolio: () => null, hasPhotoUrl: () => false }));
jest.mock('../src/WishPhotosPicker', () => ({}));
jest.mock('../src/screens/WaitlistPanel', () => ({ WaitlistPanel: () => null }));
jest.mock('../src/screens/booking/BookingDone', () => ({ BookingDone: jest.fn(() => null) }));
jest.mock('../src/screens/booking/VisitBonus', () => ({ VisitBonus: () => null }));
jest.mock('../src/screens/booking/PromoCode', () => ({ PromoCard: () => null }));
jest.mock('../src/screens/BookingProductsCard', () => ({ BookingProductsCard: () => null }));
jest.mock('../src/clientMarket', () => ({
  ClientMarketContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  useClientMarket: () => null,
  useSalonMarket: () => ({ ready: false }),
}));

const originalFetch = globalThis.fetch;
let root: ReturnType<typeof createRoot>;
afterEach(async () => {
  await act(async () => root.unmount());
  globalThis.fetch = originalFetch;
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('keeps the salon and service after denied location, and the code books the chosen time and signs in', async () => {
  jest.useFakeTimers({ now: new Date('2030-01-14T08:00:00Z') });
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
  const t = DICTIONARIES.uk;
  const salon = {
    slug: 'iris',
    name: 'Iris',
    languages: [],
    todayHours: [],
    distanceKm: null,
    priceFromGrosze: null,
    timezone: 'Europe/Warsaw',
    currency: 'PLN',
    categories: [],
    services: [
      {
        id: 'wash',
        name: 'Wash',
        durationMinutes: 15,
        priceGrosze: 4000,
        priceFromGrosze: 4000,
        priceToGrosze: 4000,
      },
      {
        id: 'cut',
        name: 'Cut',
        durationMinutes: 30,
        priceGrosze: 9000,
        priceFromGrosze: 9000,
        priceToGrosze: 9000,
      },
    ],
    staff: [
      { id: 'jan', displayName: 'Jan', serviceIds: ['wash', 'cut'], prices: [], languages: [] },
      { id: 'anna', displayName: 'Anna', serviceIds: ['cut'], prices: [], languages: [] },
    ],
  };
  const slot = {
    date: '2030-01-14',
    time: '13:30',
    start: '2030-01-14T12:30:00Z',
    staffIds: ['anna'],
  };
  const email = 'guest@example.com';
  const requests: { url: URL; body: unknown; headers: Headers }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    requests.push({
      url,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: new Headers(init?.headers),
    });
    switch (url.pathname) {
      case '/v1/public/locations': {
        const items = url.searchParams.get('q') === 'Iris' ? [salon] : [];
        return Response.json({
          items,
          total: items.length,
          page: 1,
          pageCount: 1,
          languageCounts: {},
          specialtyCounts: {},
          openNowCount: 0,
        });
      }
      case '/v1/public/offers/search':
        return Response.json({
          items: [],
          total: 0,
          totalIsComplete: true,
          page: 1,
          pageSize: 20,
          pageCount: 0,
          searchedFor: 'salon',
          correctedQuery: null,
          understoodSkills: [],
          alternatives: [],
        });
      case '/v1/public/locations/iris/booking-events':
        return new Response(null, { status: 204 });
      case '/v1/public/holds/held/code':
        return Response.json({ codeExpiresAt: '2030-01-14T08:10:00Z' });
      case '/v1/client/me/contact':
        return Response.json({ name: null, phone: null });
      case '/v1/public/locations/iris/availability':
        return Response.json({
          slots: [{ ...slot, time: '12:00', start: '2030-01-14T11:00:00Z' }, slot],
          durationMinutes: 30,
        });
      case '/v1/public/locations/iris/holds':
        return Response.json({
          ...slot,
          holdId: 'held',
          holdToken: 'test-hold',
          staffId: 'anna',
          staffName: 'Anna',
          serviceName: 'Cut',
          priceGrosze: 9000,
          currency: 'PLN',
          expiresAt: '2030-01-14T08:10:00Z',
        });
      case '/v1/public/holds/held/confirm':
        return Response.json({
          appointment: { id: 'visit' },
          session: {
            token: 'test-session',
            expiresAt: '2030-04-14T08:00:00Z',
            person: { id: 'guest', email, locale: 'uk' },
          },
        });
      default:
        throw new Error(url.pathname);
    }
  };
  await act(async () => root.render(createElement(App)));
  await act(async () => jest.mocked(HomeScreen).mock.calls.at(-1)![0].onSearch());
  await press(/^[A-Z]{2} ▾$/);
  await press('UA · ' + LANGUAGE_NAMES.uk);
  await press('catalog-filters');
  await press(t.catalog.near);
  expect(requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(getCurrentPositionAsync).not.toHaveBeenCalled();
  expect(control(t.catalog.search).accessibilityHint).toBe(t.catalog.locationFailed);
  await enter(t.catalog.search, ' Iris ');
  await act(async () => control(t.catalog.search).onSubmitEditing!());
  const question = requests.find((r) => r.url.pathname === '/v1/public/offers/search')!;
  expect(question.body).toMatchObject({ q: 'Iris' });
  expect(question.body).not.toHaveProperty('near');
  expect(question.headers.get('accept-language')).toBe('uk');
  const search = requests.at(-1)!;
  expect(search.url.searchParams.get('q')).toBe('Iris');
  expect(search.url.searchParams.has('near')).toBe(false);
  expect(search.headers.get('accept-language')).toBe('uk');
  await press(t.catalog.open);
  const page = jest.mocked(SalonScreen).mock.calls.at(-1)![0];
  expect(page).toMatchObject({ slug: 'iris', locale: 'uk', signedIn: false });
  expect(
    requests.every((r) =>
      ['/v1/public/locations', '/v1/public/offers/search'].includes(r.url.pathname),
    ),
  ).toBe(true);
  await act(async () =>
    page.onBook(salon as unknown as PublicLocation, { serviceId: 'cut', chooseStaff: true }),
  );
  // Nobody is asked to sign in before the time is chosen and held.
  await press(/^Anna/);
  await press(slot.time);
  expect(requests.some((r) => /\/(auth|code)\b/.test(r.url.pathname))).toBe(false);
  expect(requests.find((r) => r.url.pathname.endsWith('/holds'))?.body).toMatchObject({
    serviceId: 'cut',
    staffId: 'anna',
    start: slot.start,
    attemptId: expect.stringMatching(/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/),
  });
  await enter(t.book.name, 'Ada Test');
  await enter(t.book.phone, '600 100 200');
  await enter(t.book.email, 'guest@');
  await press(t.book.sendCode);
  expect(requests.some((r) => r.url.pathname.endsWith('/code'))).toBe(false);
  await enter(t.book.email, email);
  await press(t.book.sendCode);
  expect(requests.at(-1)).toMatchObject({
    url: { pathname: '/v1/public/holds/held/code' },
    body: {
      name: 'Ada Test',
      phone: '+48600100200',
      email,
      acceptTerms: true,
      locale: 'uk',
      holdToken: 'test-hold',
    },
  });
  // The last digit books the visit and signs the client in: nothing else is pressed.
  await enter(t.book.codeTitle, '12345');
  expect(requests.some((r) => r.url.pathname.endsWith('/confirm'))).toBe(false);
  await enter(t.book.codeTitle, '123456');
  const confirmations = requests.filter((r) => r.url.pathname.endsWith('/holds/held/confirm'));
  expect(confirmations).toHaveLength(1);
  expect(confirmations[0]!.body).toMatchObject({
    code: '123456',
    signIn: true,
    clientType: 'mobile',
    holdToken: 'test-hold',
  });
  expect(mockSaved).toEqual(['test-session']);
  const steps = requests
    .filter((r) => r.url.pathname.endsWith('/booking-events'))
    .map((r) => r.body as { step: string; attemptId: string; source: string });
  expect(steps.map((s) => s.step)).toEqual(['started', 'times_shown', 'details_opened']);
  expect(new Set(steps.map((s) => s.attemptId)).size).toBe(1);
  expect(jest.mocked(BookingDone).mock.calls.at(-1)?.[0]).toMatchObject({
    locale: 'uk',
    signedIn: true,
    salon: { slug: 'iris' },
    booked: { appointment: { id: 'visit' } },
  });
});
