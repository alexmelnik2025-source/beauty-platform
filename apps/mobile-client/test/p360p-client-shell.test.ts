import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import {
  AppState,
  type AppStateStatus,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { usePagerDrag, type PagerProps } from '../src/usePagerDrag';
import { ErrorText } from '../src/ui';
import { SignInForm } from '../src/screens/SignInScreen';
import { tokenStore } from '../src/storage';
import { TabBar } from '../src/TabBar';
import { VisitsScreen } from '../src/screens/VisitsScreen';

const listeners = new Set<(state: AppStateStatus) => void>();
function change(state: AppStateStatus) {
  AppState.currentState = state;
  for (const listener of listeners) listener(state);
}
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: {
    currentState: 'active',
    addEventListener(_event: string, listener: (state: AppStateStatus) => void) {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => true,
    addEventListener: () => ({ remove: vi.fn() }),
  },
  Linking: {
    getInitialURL: async () => null,
    addEventListener: () => ({ remove: vi.fn() }),
  },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
}));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('react-native-safe-area-context', async () => ({
  SafeAreaInsetsContext: (await import('react')).createContext(null),
  SafeAreaProvider: ({ children }: { children: ReactNode }) => children,
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/storage', () => ({
  tokenStore: { get: async () => 'saved', set: vi.fn() },
  recentSalonsStore: { get: async () => [] },
  searchHistoryStore: { get: async () => [], clear: async () => undefined },
}));
vi.mock('../src/ui', async () => ({
  colors: {},
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  LoadingCards: vi.fn(() => null),
  MarketRootContext: (await import('react')).createContext(null),
}));
vi.mock('../src/clientMarket', async () => ({
  ClientMarketContext: (await import('react')).createContext(null),
  useClientMarket: vi.fn(),
}));
vi.mock('../src/push', () => ({ useClientPush: vi.fn() }));
vi.mock('../src/visitCopyStore', () => ({
  visitCopyStore: { get: async () => null, set: vi.fn(), clear: vi.fn() },
}));
vi.mock('../src/screens/DeleteAccountScreen', () => ({ DeleteAccountScreen: () => null }));
vi.mock('../src/screens/AppearanceScreen', () => ({ AppearanceScreen: () => null }));
vi.mock('../src/screens/home/HomeVisit', () => ({ HomeVisit: () => null }));
vi.mock('../src/themeChoice', () => ({ chooseTheme: vi.fn(), startTheme: () => 'Classic' }));

let drag: ReturnType<typeof usePagerDrag>;
vi.mock('../src/PagerSurface', () => ({
  PagerSurface(props: PagerProps) {
    drag = usePagerDrag(props);
    return props.children[props.index];
  },
}));
vi.mock('../src/TabBar', () => ({ TabBar: vi.fn(() => null) }));
vi.mock('../src/TabBarLens', () => ({ TabIcon: () => null }));
vi.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
vi.mock('../src/screens/ProfileEmpty', async () => ({
  ProfileCatalogContext: (await import('react')).createContext(null),
}));
vi.mock('../src/screens/SignInScreen', () => ({ SignInForm: vi.fn(() => null) }));
vi.mock('../src/screens/HomeScreen', () => ({ HomeScreen: vi.fn(() => null) }));
vi.mock('../src/screens/VisitsScreen', () => ({ VisitsScreen: vi.fn(() => null) }));
vi.mock('../src/screens/SalonScreen', () => ({ SalonScreen: vi.fn(() => null) }));
vi.mock('../src/screens/invib/WorkScreen', () => ({ WorkScreen: () => null }));
vi.mock('../src/screens/SpecialistScreen', () => ({ SpecialistScreen: vi.fn(() => null) }));
vi.mock('../src/screens/CatalogScreen', () => ({ CatalogScreen: () => null }));
vi.mock('../src/screens/ShopScreen', () => ({ ShopScreen: () => null }));
vi.mock('../src/screens/OpenBooking', () => ({ OpenBooking: vi.fn(() => null) }));
vi.mock('../src/screens/BookingScreen', () => ({ BookingScreen: vi.fn(() => null) }));
vi.mock('../src/screens/PushVisit', () => ({ PushVisit: () => null }));
vi.mock('../src/screens/voucher/BuyVoucher', () => ({ BuyVoucher: () => null }));
vi.mock('../src/screens/voucher/VoucherOrderScreen', () => ({ VoucherOrderScreen: () => null }));

let root: ReturnType<typeof createRoot>;
const request = vi.fn<typeof fetch>();
async function mount() {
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
    }) as unknown as HTMLElement,
  );
  // The upcoming visits are also read for the offline copy; these tests count the session checks.
  vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) =>
    String(args[0]).endsWith('/v1/client/me')
      ? request(...args)
      : Promise.resolve(Response.json({ items: [] })),
  );
  await act(async () => root.render(createElement(App)));
}
afterEach(async () => {
  await act(async () => root.unmount());
  listeners.clear();
  AppState.currentState = 'active';
  vi.useRealTimers();
  request.mockReset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const person = { id: 'client', locale: 'pl' };
const tab = () => vi.mocked(TabBar).mock.calls.at(-1)![0];
const account = () => vi.mocked(VisitsScreen).mock.calls.at(-1)![0];

it('waits out the offline retry in background and restores once on wake', async () => {
  vi.useFakeTimers();
  const pending = Promise.withResolvers<Response>();
  request
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockReturnValueOnce(pending.promise);
  await mount();
  expect(ErrorText).toHaveBeenCalled();
  change('background');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => {
    change('inactive');
    change('active');
    change('active');
  });
  expect(request).toHaveBeenCalledTimes(2);
  expect(TabBar).not.toHaveBeenCalled();
  await act(async () => pending.resolve(Response.json(person)));
  await act(async () => tab().onSelect('visits'));
  expect(account().person).toEqual(person);
  await act(async () => {
    change('inactive');
    change('active');
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(request).toHaveBeenCalledTimes(2);
  expect(tokenStore.set).not.toHaveBeenCalledWith(null);
});

it('keeps the profile after an offline resume and rechecks on the next background cycle', async () => {
  request
    .mockResolvedValueOnce(Response.json(person))
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  await mount();
  await act(async () => tab().onSelect('profile'));
  await act(async () => {
    change('background');
    change('inactive');
    change('active');
    change('active');
  });
  expect(request).toHaveBeenCalledTimes(2);
  expect(tab().selected).toBe('profile');
  expect(account().api.signedIn).toBe(true);
  expect(SignInForm).not.toHaveBeenCalled();
  expect(tokenStore.set).not.toHaveBeenCalledWith(null);
  await act(async () => {
    change('background');
    change('active');
  });
  expect(request).toHaveBeenCalledTimes(3);
  expect(tokenStore.set).toHaveBeenCalledWith(null);
  expect(vi.mocked(SignInForm).mock.calls.at(-1)![0].api.signedIn).toBe(false);
});

function touch(pageX: number, released = false) {
  return {
    target: 1,
    nativeEvent: { pageX, pageY: 60, touches: released ? [] : [{}] },
  } as unknown as GestureResponderEvent;
}

it('drops a swipe interrupted by visit details and accepts immediate swipes both ways after closing', async () => {
  request.mockResolvedValueOnce(Response.json(person));
  await mount();
  await act(async () => tab().onSelect('visits'));
  drag.onLayout({ nativeEvent: { layout: { width: 320 } } } as LayoutChangeEvent);
  const interrupted = drag;
  interrupted.onStartShouldSetResponderCapture(touch(200));
  expect(interrupted.onMoveShouldSetResponderCapture(touch(100))).toBe(true);
  await act(async () => account().onDetailChange!(true));
  await act(async () => interrupted.onResponderRelease(touch(50, true)));
  expect(tab().selected).toBe('visits');
  drag.onStartShouldSetResponderCapture(touch(200));
  expect(drag.onMoveShouldSetResponderCapture(touch(100))).toBe(false);
  await act(async () => account().onDetailChange!(false));

  for (const [dx, section] of [
    [-71, 'profile'],
    [71, 'visits'],
    [-71, 'profile'],
  ] as const) {
    await act(async () => {
      drag.onStartShouldSetResponderCapture(touch(160));
      expect(drag.onMoveShouldSetResponderCapture(touch(160 + dx))).toBe(true);
      drag.onResponderRelease(touch(160 + dx, true));
    });
    expect(tab().selected).toBe(section);
    expect(account()).toMatchObject({ section, visible: true, person });
  }
});
