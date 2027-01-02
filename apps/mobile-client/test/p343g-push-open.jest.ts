import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App';
import { SignInForm } from '../src/screens/SignInScreen';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { VisitScreen } from '../src/screens/VisitScreen';
import { TabBar } from '../src/TabBar';
import { tokenStore } from '../src/storage';
import { ErrorText } from '../src/ui';
const mockRemove = jest.fn();
let mockState: (state: string) => void;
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
    return { remove: mockRemove };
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

const visits = () =>
  request.mock.calls.filter(([url]) => String(url).includes('/client/appointments/'));

async function openNotification(state: string, data: Record<string, string>) {
  const response = notification('push-id', data);
  if (state === 'closed') {
    mockInitial = response;
    await mount();
    expect(mockInitial).toBeNull();
    return;
  }
  await mount();
  if (state === 'signed out') {
    await act(async () => tab().onSelect('profile'));
    await act(async () => {
      await account().onSignOut();
    });
    expect(SignInForm).toHaveBeenCalled();
    expect(mockRemove).toHaveBeenCalledTimes(1);
    jest.mocked(VisitsScreen).mockClear();

    // Expo retains a tap while the signed-out app has no active listener.
    mockInitial = response;
    await act(async () => mockTap(response));
    expect(mockInitial).toBe(response);
    expect(visits()).toHaveLength(0);
    expect(VisitScreen).not.toHaveBeenCalled();
    expect(VisitsScreen).not.toHaveBeenCalled();

    await login('first');
    expect(mockInitial).toBeNull();
    return;
  }
  expect(tab().selected).toBe('home');
  await act(async () => {
    if (state === 'background') {
      mockState('background');
      mockState('active');
    }
    mockTap(response);
  });
}

// N126: cover every CLIENT_PUSH_TYPES destination through the app and Expo response listener.
for (const state of ['closed', 'background', 'foreground', 'signed out']) {
  it.each([
    'client_confirmation',
    'client_awaiting_approval',
    'client_reminder_days',
    'client_reminder',
    'client_rescheduled',
    'client_changed',
    'client_cancelled',
    'visit_summary',
  ])(state + ': opens the requested visit on a %s tap', async (type) => {
    const appointmentId = 'visit-' + type;
    request.mockImplementation(async (url) =>
      Response.json(
        String(url).endsWith('/appointments/' + appointmentId) ? { id: appointmentId } : person,
      ),
    );
    await openNotification(state, { type, appointmentId });
    expect(visits()).toHaveLength(1);
    if (state === 'signed out') {
      expect(new Headers(visits()[0]![1]?.headers).get('authorization')).toBe('Bearer renewed');
    }
    expect(jest.mocked(VisitScreen).mock.calls.at(-1)?.[0].visit.id).toBe(appointmentId);
  });

  it(state + ': opens the requested waitlist offer', async () => {
    await openNotification(state, { type: 'waitlist_offer', waitlistEntryId: 'offer-126' });
    expect(account()).toMatchObject({
      section: 'visits',
      offerEntryId: 'offer-126',
      visible: true,
    });
    expect(visits()).toHaveLength(0);
  });

  it.each([
    ['birthday_gift', 'bonuses'],
    ['referral_reward', 'bonuses'],
    ['voucher_paid', 'vouchers'],
  ])(state + ': opens the wallet for %s', async (type, initialWallet) => {
    await openNotification(state, { type, organizationId: 'salon' });
    expect(account()).toMatchObject({ section: 'profile', initialWallet, visible: true });
    expect(visits()).toHaveLength(0);
  });
}

for (const state of ['closed', 'background', 'foreground']) {
  it(state + ': ignores a staff shop order even with a visit reference', async () => {
    await openNotification(state, {
      type: 'shop.order_new',
      orderId: 'order',
      appointmentId: 'other',
    });
    expect(tab().selected).toBe('home');
    expect(visits()).toHaveLength(0);
  });
}

it('drops the old listener and never displays the previous client’s visit on a new tap', async () => {
  await mount();
  const previous = mockTap;
  const response = notification('old', { type: 'client_rescheduled', appointmentId: 'private' });
  await act(async () => tab().onSelect('profile'));
  await act(async () => {
    await account().onSignOut();
  });
  expect(mockRemove).toHaveBeenCalledTimes(1);
  await login('second');
  await act(async () => tab().onSelect('visits'));
  expect(account().person.id).toBe('second');
  await act(async () => previous(response));
  expect(visits()).toHaveLength(0);

  // The push carries no owner. The current session must resolve the visit.
  request.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await act(async () => mockTap(response));
  expect(visits()).toHaveLength(1);
  const [url, options] = visits()[0]!;
  expect(String(url)).toMatch(/\/appointments\/private$/);
  expect(new Headers(options?.headers).get('authorization')).toBe('Bearer renewed');
  expect(ErrorText).toHaveBeenCalled();
  expect(VisitScreen).not.toHaveBeenCalled();
});
