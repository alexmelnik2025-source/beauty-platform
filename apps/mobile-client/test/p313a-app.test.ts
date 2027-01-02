import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import { tokenStore } from '../src/storage';
import { ClientTabPager } from '../src/ClientTabPager';
import { TabBar } from '../src/TabBar';
import { SalonScreen } from '../src/screens/SalonScreen';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { Button, ErrorText } from '../src/ui';

let receive: (event: { url: string }) => void;
const initial = vi.fn<() => Promise<string | null>>();
vi.mock('expo-secure-store', () => ({ getItem: () => null }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  Linking: {
    getInitialURL: () => initial(),
    addEventListener: (_: string, handler: typeof receive) => {
      receive = handler;
      return { remove: vi.fn() };
    },
  },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: () => null,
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
vi.mock('../src/ui', async () => ({
  colors: {},
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  LoadingCards: () => null,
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
vi.mock('../src/screens/SignInScreen', () => ({ SignInForm: () => null }));
vi.mock('../src/screens/HomeScreen', () => ({ HomeScreen: () => null }));
vi.mock('../src/screens/home/HomeVisit', () => ({ HomeVisit: () => null }));
vi.mock('../src/screens/VisitsScreen', () => ({ VisitsScreen: vi.fn(() => null) }));
vi.mock('../src/screens/SalonScreen', () => ({ SalonScreen: vi.fn(() => null) }));
vi.mock('../src/screens/invib/WorkScreen', () => ({ WorkScreen: () => null }));
vi.mock('../src/screens/SpecialistScreen', () => ({ SpecialistScreen: vi.fn(() => null) }));
vi.mock('../src/screens/CatalogScreen', () => ({ CatalogScreen: () => null }));
vi.mock('../src/screens/ShopScreen', () => ({ ShopScreen: () => null }));
vi.mock('../src/screens/OpenBooking', () => ({ OpenBooking: () => null }));
vi.mock('../src/screens/BookingScreen', () => ({ BookingScreen: () => null }));
vi.mock('../src/screens/PushVisit', () => ({ PushVisit: () => null }));
vi.mock('../src/screens/voucher/BuyVoucher', () => ({ BuyVoucher: () => null }));
vi.mock('../src/screens/voucher/VoucherOrderScreen', () => ({ VoucherOrderScreen: () => null }));

let root: ReturnType<typeof createRoot>;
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
  initial.mockResolvedValue(null);
  await act(async () => root.render(createElement(App)));
}
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
const visits = () => act(async () => vi.mocked(TabBar).mock.calls.at(-1)![0].onSelect('visits'));

it('keeps the newer salon when the launch URL arrives late', async () => {
  const launch = Promise.withResolvers<string>();
  initial.mockReturnValueOnce(launch.promise);
  await mount();
  await act(async () => receive({ url: 'beauty-client://s/new' }));
  await act(async () => launch.resolve('beauty-client://s/old'));
  expect(vi.mocked(SalonScreen).mock.calls.at(-1)![0].slug).toBe('new');
});

it('returns from guest sign-in when the visits tab is tapped again', async () => {
  await mount();
  await visits();
  await act(async () => vi.mocked(Button).mock.calls[0]![0].onPress());
  const pager = () => vi.mocked(ClientTabPager).mock.calls.at(-1)![0];
  expect(pager().selected).toBe('profile');
  await visits();
  expect(pager()).toMatchObject({ selected: 'visits', swipeEnabled: true });
});

it('ignores an unrelated URL while waiting for the launch link', async () => {
  const launch = Promise.withResolvers<string>();
  initial.mockReturnValueOnce(launch.promise);
  await mount();
  await act(async () => receive({ url: 'beauty-client://other' }));
  await act(async () => launch.resolve('beauty-client://s/studio'));
  expect(vi.mocked(SalonScreen).mock.calls.at(-1)![0].slug).toBe('studio');
});

const person = { id: 'a', locale: 'pl' };

it.each(['[]', '{}', 'true'])('offers a retry for an invalid profile response %s', async (body) => {
  vi.mocked(tokenStore.get).mockResolvedValueOnce('saved').mockResolvedValueOnce('saved');
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValueOnce(new Response(body)).mockResolvedValueOnce(Response.json(person)),
  );
  await mount();
  expect(ErrorText).toHaveBeenCalled();
  await act(async () => vi.mocked(Button).mock.calls[0]![0].onPress());
  await visits();
  expect(vi.mocked(VisitsScreen).mock.calls.at(-1)![0].person.id).toBe(person.id);
});

it('sends one logout for two calls while the first is pending', async () => {
  vi.mocked(tokenStore.get).mockResolvedValueOnce('saved');
  const pending = Promise.withResolvers<Response>();
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json(person))
    .mockReturnValue(pending.promise);
  vi.stubGlobal('fetch', request);
  await mount();
  await visits();
  request.mockClear();
  const { onSignOut } = vi.mocked(VisitsScreen).mock.calls.at(-1)![0];
  await act(async () => {
    const both = Promise.all([onSignOut(), onSignOut()]);
    pending.resolve(new Response(null, { status: 204 }));
    await both;
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(tokenStore.set).toHaveBeenCalledWith(null);
});
