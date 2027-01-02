import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import type { PublicLocation } from '../src/api';
import { HomeScreen } from '../src/screens/HomeScreen';
import { SignInForm } from '../src/screens/SignInScreen';
import { BookingScreen } from '../src/screens/BookingScreen';
import { OpenBooking } from '../src/screens/OpenBooking';
import { tokenStore } from '../src/storage';
import { TabBar } from '../src/TabBar';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { Button, ErrorText, LoadingCards } from '../src/ui';

const initial = vi.fn<() => Promise<string | null>>(async () => null);
vi.mock('expo-secure-store', () => ({ getItem: () => null }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  Linking: {
    getInitialURL: () => initial(),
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
  tokenStore: { get: vi.fn(async () => null), set: vi.fn() },
  recentSalonsStore: { get: async () => [] },
  searchHistoryStore: { get: async () => [], clear: async () => undefined },
}));
vi.mock('../src/visitCopyStore', () => ({
  visitCopyStore: { get: async () => null, set: vi.fn(), clear: vi.fn() },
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
vi.mock('../src/ClientTabPager', () => ({
  ClientTabPager: vi.fn(
    ({ selected, children }: { selected: string; children: Record<string, ReactNode> }) =>
      children[selected],
  ),
}));
vi.mock('../src/TabBar', () => ({ TabBar: vi.fn(() => null) }));
vi.mock('../src/TabBarLens', () => ({ TabIcon: () => null }));
vi.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
vi.mock('../src/screens/ProfileEmpty', async () => ({
  ProfileCatalogContext: (await import('react')).createContext(null),
}));
vi.mock('../src/screens/SignInScreen', () => ({ SignInForm: vi.fn(() => null) }));
vi.mock('../src/screens/HomeScreen', () => ({ HomeScreen: vi.fn(() => null) }));
vi.mock('../src/screens/home/HomeVisit', () => ({ HomeVisit: () => null }));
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
  vi.stubGlobal('fetch', request);
  await act(async () => root.render(createElement(App)));
}
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  request.mockReset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const person = { id: 'client', locale: 'pl' };
const salon = { slug: 'studio' } as PublicLocation;
const serviceId = '0f8fad5b-d9cb-469f-a165-70867728950e';
const staffId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const link = `beauty-client://b/studio?service=${serviceId}&staff=${staffId}`;

it('opens an empty guest home on first launch without requesting a profile', async () => {
  const storage = Promise.withResolvers<null>();
  vi.mocked(tokenStore.get).mockReturnValueOnce(storage.promise);
  await mount();
  expect(vi.mocked(LoadingCards).mock.calls.at(-1)![0].label).toMatch(/\S/);
  expect(TabBar).not.toHaveBeenCalled();
  await act(async () => storage.resolve(null));
  expect(vi.mocked(TabBar).mock.calls.at(-1)![0].selected).toBe('home');
  expect(vi.mocked(HomeScreen).mock.calls.at(-1)![0]).toMatchObject({ visible: true, recent: [] });
  expect(SignInForm).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it('clears an expired session at launch and offers sign-in on the profile tab', async () => {
  vi.mocked(tokenStore.get).mockResolvedValueOnce('saved');
  request.mockResolvedValueOnce(new Response(null, { status: 401 }));
  await mount();
  expect(tokenStore.set).toHaveBeenCalledWith(null);
  expect(ErrorText).not.toHaveBeenCalled();
  await act(async () => vi.mocked(TabBar).mock.calls.at(-1)![0].onSelect('profile'));
  expect(vi.mocked(SignInForm).mock.calls.at(-1)![0].api.signedIn).toBe(false);
  expect(VisitsScreen).not.toHaveBeenCalled();
});

it('J097: opens for a guest when the phone storage stays unreadable after a retry', async () => {
  const broken = new Error('Could not decrypt the value');
  vi.mocked(tokenStore.get).mockRejectedValueOnce(broken).mockRejectedValueOnce(broken);
  await mount();
  expect(ErrorText).toHaveBeenCalled();
  expect(TabBar).not.toHaveBeenCalled();
  await act(async () => vi.mocked(Button).mock.calls.at(-1)![0].onPress());
  await act(async () => vi.mocked(TabBar).mock.calls.at(-1)![0].onSelect('profile'));
  expect(SignInForm).toHaveBeenCalled();
  expect(tokenStore.set).not.toHaveBeenCalled();
});

it('waits for the profile before opening a preselected booking from the launch URL', async () => {
  const profile = Promise.withResolvers<Response>();
  vi.mocked(tokenStore.get).mockResolvedValueOnce('saved');
  request.mockReturnValueOnce(profile.promise);
  initial.mockResolvedValueOnce(link);
  await mount();
  const open = vi.mocked(OpenBooking).mock.calls.at(-1)![0];
  expect(open.slug).toBe(salon.slug);
  await act(async () => open.onLoaded(salon));
  expect(BookingScreen).not.toHaveBeenCalled();
  await act(async () => profile.resolve(Response.json(person)));
  expect(vi.mocked(BookingScreen).mock.calls.at(-1)![0]).toMatchObject({
    salon,
    person,
    locale: person.locale,
    preset: { serviceId, staffId },
  });
});

it('ignores a late salon response after leaving the launch link during startup', async () => {
  const storage = Promise.withResolvers<null>();
  vi.mocked(tokenStore.get).mockReturnValueOnce(storage.promise);
  initial.mockResolvedValueOnce(link);
  await mount();
  const open = vi.mocked(OpenBooking).mock.calls.at(-1)![0];
  await act(async () => open.onBack());
  await act(async () => storage.resolve(null));
  await act(async () => open.onLoaded(salon));
  expect(BookingScreen).not.toHaveBeenCalled();
  expect(vi.mocked(HomeScreen).mock.calls.at(-1)![0].visible).toBe(true);
});

it('keeps the session offline and starts just one profile request for two retry taps', async () => {
  vi.useFakeTimers();
  const retry = Promise.withResolvers<Response>();
  vi.mocked(tokenStore.get).mockResolvedValueOnce('saved').mockResolvedValueOnce('saved');
  request
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockReturnValue(retry.promise);
  await mount();
  expect(ErrorText).toHaveBeenCalled();
  expect(TabBar).not.toHaveBeenCalled();
  const button = vi.mocked(Button).mock.calls.at(-1)![0];
  expect(button.label).toMatch(/\S/);
  await act(async () => {
    button.onPress();
    button.onPress();
  });
  await act(async () => vi.advanceTimersByTimeAsync(5000).then(() => undefined));
  expect(request).toHaveBeenCalledTimes(2);
  expect(tokenStore.set).not.toHaveBeenCalledWith(null);
  await act(async () => retry.resolve(Response.json(person)));
  await act(async () => vi.mocked(TabBar).mock.calls.at(-1)![0].onSelect('visits'));
  expect(vi.mocked(VisitsScreen).mock.calls.at(-1)![0].person).toEqual(person);
});
