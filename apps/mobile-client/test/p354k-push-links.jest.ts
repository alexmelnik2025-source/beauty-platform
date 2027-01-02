import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App';
import { SignInForm } from '../src/screens/SignInScreen';
import { CatalogScreen } from '../src/screens/CatalogScreen';
import { SalonScreen } from '../src/screens/SalonScreen';
import { DICTIONARIES } from '../src/i18n';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { VisitScreen } from '../src/screens/VisitScreen';
import { TabBar } from '../src/TabBar';
import { tokenStore } from '../src/storage';
import { ErrorText } from '../src/ui';
let mockUrl: (event: { url: string }) => void;
let mockTap: (response: ReturnType<typeof notification>) => void;
let mockInitial: ReturnType<typeof notification> | null;
const notification = (id: string, data: Record<string, string>) => ({
  notification: { request: { identifier: id, content: { data } } },
});

jest.mock('expo-notifications', () => ({
  getLastNotificationResponse: () => mockInitial,
  clearLastNotificationResponse: () => {
    mockInitial = null;
  },
  addNotificationResponseReceivedListener: (listener: typeof mockTap) => {
    mockTap = listener;
    return { remove: () => {} };
  },
  setNotificationHandler: () => {},
  getPermissionsAsync: async () => ({ granted: false, canAskAgain: false }),
}));
jest.mock('expo-secure-store', () => ({}));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'ios' },
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: () => {} }),
  },
  Linking: {
    getInitialURL: async () => null,
    addEventListener: (_: string, listener: typeof mockUrl) => {
      mockUrl = listener;
      return { remove: () => {} };
    },
  },
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaInsetsContext: jest.requireActual<typeof import('react')>('react').createContext(null),
  SafeAreaProvider: ({ children }: { children: ReactNode }) => children,
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../src/storage', () => ({
  tokenStore: { get: jest.fn(), set: async () => {} },
  recentSalonsStore: { get: async () => [] },
  searchHistoryStore: { get: async () => [], clear: async () => undefined },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: () => null,
  ErrorText: jest.fn(() => null),
  LoadingCards: () => null,
  MarketRootContext: jest.requireActual<typeof import('react')>('react').createContext(null),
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
jest.mock('../src/TabBar', () => ({ TabBar: jest.fn(() => null) }));
jest.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
jest.mock('../src/screens/ProfileEmpty', () => ({
  ProfileCatalogContext: jest.requireActual<typeof import('react')>('react').createContext(null),
}));
jest.mock('../src/screens/SignInScreen', () => ({ SignInForm: jest.fn(() => null) }));
jest.mock('../src/screens/VisitsScreen', () => ({ VisitsScreen: jest.fn(() => null) }));
jest.mock('../src/screens/VisitScreen', () => ({ VisitScreen: jest.fn(() => null) }));
jest.mock('../src/screens/BookingScreen', () => ({ BookingScreen: () => null }));
jest.mock('../src/screens/OpenBooking', () => ({ OpenBooking: () => null }));
jest.mock('../src/screens/SalonScreen', () => ({ SalonScreen: jest.fn(() => null) }));
jest.mock('../src/screens/HomeScreen', () => ({ HomeScreen: () => null }));
jest.mock('../src/screens/CatalogScreen', () => ({ CatalogScreen: jest.fn(() => null) }));
jest.mock('../src/screens/ShopScreen', () => ({ ShopScreen: () => null }));

const person = { id: 'first', locale: 'pl' };
const request = jest.fn<typeof fetch>();
const originalFetch = globalThis.fetch;
let root: ReturnType<typeof createRoot>;
const mount = () => act(async () => root.render(createElement(App)));
const tab = () => jest.mocked(TabBar).mock.calls.at(-1)![0];
const salon = () => jest.mocked(SalonScreen).mock.lastCall![0];
async function login(id: string) {
  const form = jest.mocked(SignInForm).mock.calls.at(-1)![0];
  request.mockResolvedValueOnce(Response.json({ token: 'renewed', person: { ...person, id } }));
  await act(async () =>
    form.onSignedIn(await form.api.verifyCode('test@example.com', '123456', 'pl')),
  );
}
beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  mockInitial = null;
  jest.mocked(tokenStore.get).mockResolvedValue('saved');
  globalThis.fetch = request.mockImplementation(async () => Response.json(person));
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
  globalThis.fetch = originalFetch;
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const visits = () =>
  request.mock.calls.filter(([url]) => String(url).includes('/client/appointments/'));

const salonUrl = 'beauty-client://b/studio';
const follow = (url: string) => act(async () => mockUrl({ url }));
const reminder = (identifier: string) =>
  notification(identifier, { type: 'client_reminder', appointmentId: 'private' });
const tap = (identifier: string) => act(async () => mockTap(reminder(identifier)));

it('defers a launch notification until login and resolves it only for the current client', async () => {
  jest.mocked(tokenStore.get).mockResolvedValue(null);
  mockInitial = reminder('launch');
  await mount();
  await follow(salonUrl);
  expect(salon()).toMatchObject({ slug: 'studio', signedIn: false });
  expect(mockInitial).not.toBeNull();
  expect(visits()).toHaveLength(0);
  await act(async () => salon().onBack());
  await act(async () => tab().onSelect('profile'));
  request.mockImplementation(async () => Response.json({}, { status: 403 }));
  await login('second');
  expect(mockInitial).toBeNull();
  expect(visits()).toHaveLength(1);
  const [url, options] = visits()[0]!;
  expect(String(url)).toMatch(/\/appointments\/private$/);
  expect(new Headers(options?.headers).get('authorization')).toBe('Bearer renewed');
  expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(DICTIONARIES.pl.error.generic);
  expect(VisitScreen).not.toHaveBeenCalled();
  await follow(salonUrl);
  expect(salon()).toMatchObject({ slug: 'studio', signedIn: true });
});

it.each(['first', 'second'])(
  'resumes an expired visit only for its owner after signing in as %s',
  async (id) => {
    await mount();
    request.mockResolvedValueOnce(Response.json({}, { status: 401 }));
    await tap('expired');
    expect(SignInForm).toHaveBeenCalled();
    expect(VisitScreen).not.toHaveBeenCalled();
    await follow('beauty-client://visits/private');
    await follow('beauty-client://b/%E0%A4');
    expect(SalonScreen).not.toHaveBeenCalled();
    request.mockImplementation(async () => Response.json({ id: 'private' }));
    await login(id);
    if (id === 'first') {
      expect(visits()).toHaveLength(2);
      expect(jest.mocked(VisitScreen).mock.lastCall?.[0].visit.id).toBe('private');
    } else {
      expect(visits()).toHaveLength(1);
      expect(VisitScreen).not.toHaveBeenCalled();
      expect(jest.mocked(VisitsScreen).mock.lastCall?.[0].person.id).toBe('second');
    }
  },
);

it('can reopen the same salon after a deleted visit without replaying the old notification', async () => {
  await mount();
  await follow(salonUrl);
  expect(salon().slug).toBe('studio');
  jest.mocked(SalonScreen).mockClear();
  request.mockResolvedValueOnce(Response.json({}, { status: 404 }));
  await tap('deleted');
  expect(jest.mocked(ErrorText).mock.lastCall?.[0].children).toBe(DICTIONARIES.pl.error.notFound);
  await follow(salonUrl);
  expect(salon().slug).toBe('studio');
  await tap('deleted');
  expect(visits()).toHaveLength(1);
  expect(VisitScreen).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(Response.json({ id: 'next' }));
  await act(async () =>
    mockTap(notification('new', { type: 'client_changed', appointmentId: 'next' })),
  );
  expect(visits()).toHaveLength(2);
  expect(jest.mocked(VisitScreen).mock.lastCall?.[0].visit.id).toBe('next');
});

it('cancels the pending visit when the client chooses a valid salon link before signing back in', async () => {
  await mount();
  request.mockResolvedValueOnce(Response.json({}, { status: 401 }));
  await tap('expired');
  expect(SignInForm).toHaveBeenCalled();
  await follow(salonUrl);
  expect(salon()).toMatchObject({ slug: 'studio', signedIn: false });
  await act(async () => salon().onBack());
  await login('first');
  expect(jest.mocked(VisitsScreen).mock.lastCall?.[0].person.id).toBe('first');
  expect(visits()).toHaveLength(1);
  expect(VisitScreen).not.toHaveBeenCalled();
});

it('opens the search of a "somebody is free" push, also when it started the app', async () => {
  const alert = (searchAlertId: string) => ({ type: 'search_alert', searchAlertId });
  mockInitial = notification('launch', alert('first-alert'));
  await mount();
  expect(jest.mocked(CatalogScreen).mock.lastCall?.[0]).toMatchObject({
    alertId: 'first-alert',
    signedIn: true,
  });
  await act(async () => mockTap(notification('next', alert('second-alert'))));
  expect(jest.mocked(CatalogScreen).mock.lastCall?.[0].alertId).toBe('second-alert');
  expect(visits()).toHaveLength(0);
});
