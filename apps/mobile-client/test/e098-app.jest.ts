import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App';
import { SignInForm } from '../src/screens/SignInScreen';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { PushVisit } from '../src/screens/PushVisit';
import { TabBar } from '../src/TabBar';
import { tokenStore } from '../src/storage';

let mockState: (state: string) => void;
let mockTap: (response: unknown) => void;
let mockInitial: unknown;
const notification = (id: string, data = { appointmentId: id } as Record<string, string>) => ({
  notification: { request: { identifier: id, content: { data } } },
});

jest.mock('../src/screens/home/HomeVisit', () => ({ HomeVisit: () => null }));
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
    addEventListener: (_: string, listener: typeof mockState) => {
      mockState = listener;
      return { remove: () => {} };
    },
  },
  Linking: { getInitialURL: async () => null, addEventListener: () => ({ remove: () => {} }) },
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
  ErrorText: () => null,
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
jest.mock('../src/screens/PushVisit', () => ({ PushVisit: jest.fn(() => null) }));
jest.mock('../src/screens/BookingScreen', () => ({ BookingScreen: () => null }));
jest.mock('../src/screens/OpenBooking', () => ({ OpenBooking: () => null }));
jest.mock('../src/screens/SalonScreen', () => ({ SalonScreen: () => null }));
jest.mock('../src/screens/HomeScreen', () => ({ HomeScreen: () => null }));
jest.mock('../src/screens/CatalogScreen', () => ({ CatalogScreen: () => null }));
jest.mock('../src/screens/ShopScreen', () => ({ ShopScreen: () => null }));

const person = { id: 'first', locale: 'pl' };
const request = jest.fn<typeof fetch>();
const originalFetch = globalThis.fetch;
let root: ReturnType<typeof createRoot>;
const mount = () => act(async () => root.render(createElement(App)));
const tab = () => jest.mocked(TabBar).mock.calls.at(-1)![0];
const account = () => jest.mocked(VisitsScreen).mock.calls.at(-1)![0];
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

it('recovers a saved session without tapping Retry once the connection returns', async () => {
  request.mockRejectedValueOnce(new TypeError('Network request failed'));
  await mount();
  expect(TabBar).not.toHaveBeenCalled();
  await act(async () => jest.advanceTimersByTimeAsync(10000));
  expect(TabBar).toHaveBeenCalled();
  await act(async () => tab().onSelect('visits'));
  expect(account().person.id).toBe('first');
});

it.each(['first', 'second'])(
  'returns to the notification visit only for the same client (%s)',
  async (id) => {
    await mount();
    await act(async () => tab().onSelect('profile'));
    await act(async () => mockTap(notification('visit')));
    expect(jest.mocked(PushVisit).mock.calls.at(-1)?.[0].id).toBe('visit');
    request.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await act(async () => {
      mockState('background');
      mockState('active');
    });
    jest.mocked(PushVisit).mockClear();
    expect(SignInForm).toHaveBeenCalled();
    await login(id);
    if (id === 'first') expect(jest.mocked(PushVisit).mock.calls.at(-1)?.[0].id).toBe('visit');
    else expect(PushVisit).not.toHaveBeenCalled();
  },
);

it.each([true, false])(
  'opens the launch notification after authentication (saved session %s)',
  async (saved) => {
    mockInitial = notification('cold');
    if (!saved) jest.mocked(tokenStore.get).mockResolvedValue(null);
    await mount();
    if (!saved) {
      expect(PushVisit).not.toHaveBeenCalled();
      await act(async () => tab().onSelect('profile'));
      await login('first');
    }
    expect(jest.mocked(PushVisit).mock.calls.at(-1)?.[0].id).toBe('cold');
  },
);

it('does not pass the previous account’s offer to the next client', async () => {
  await mount();
  await act(async () =>
    mockTap(notification('offer', { type: 'waitlist_offer', waitlistEntryId: 'private' })),
  );
  expect(account().offerEntryId).toBe('private');
  await act(async () => tab().onSelect('profile'));
  await act(async () => {
    await account().onSignOut();
  });
  await login('second');
  await act(async () => tab().onSelect('visits'));
  expect(account().person.id).toBe('second');
  expect(account().offerEntryId).toBeUndefined();
});

it('opens the tabs without a pending visit when the profile lacks an id', async () => {
  request.mockResolvedValueOnce(Response.json({ locale: 'pl', email: 'client@example.test' }));
  await mount();
  expect(tab().selected).toBe('home');
  expect(PushVisit).not.toHaveBeenCalled();
});
