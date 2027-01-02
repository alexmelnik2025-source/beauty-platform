import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { LanguageRow } from '../src/LanguageRow';
import { TabBar } from '../src/TabBar';
import { Button, Pressable } from '../src/ui';
import { DICTIONARIES } from '../src/i18n';
import { tokenStore } from '../src/storage';

vi.mock('expo-secure-store', () => ({ getItem: () => null }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  Linking: {
    getInitialURL: async () => null,
    addEventListener: () => ({ remove: vi.fn() }),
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
  Pressable: vi.fn(() => null),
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
vi.mock('../src/FormFeedback', () => ({
  FieldGroup: ({ children }: { children: ReactNode }) => children,
  FormFeedback: () => null,
}));
vi.mock('../src/screens/ProfileEmpty', async () => ({
  ProfileCatalogContext: (await import('react')).createContext(null),
}));
vi.mock('../src/screens/SignInScreen', () => ({ SignInForm: () => null }));
vi.mock('../src/screens/HomeScreen', () => ({ HomeScreen: () => null }));
vi.mock('../src/screens/home/HomeVisit', () => ({ HomeVisit: () => null }));
vi.mock('../src/visitCopyStore', () => ({
  visitCopyStore: { get: async () => null, set: async () => {}, clear: async () => {} },
}));
vi.mock('../src/screens/VisitsScreen', () => ({
  VisitsScreen: ({
    locale,
    t,
    onLocale,
  }: React.ComponentProps<typeof LanguageRow> & { t: { language: string } }) =>
    createElement(LanguageRow, { locale, label: t.language, onLocale }),
}));
vi.mock('../src/screens/SalonScreen', () => ({ SalonScreen: vi.fn(() => null) }));
vi.mock('../src/screens/invib/WorkScreen', () => ({ WorkScreen: () => null }));
vi.mock('../src/screens/SpecialistScreen', () => ({ SpecialistScreen: () => null }));
vi.mock('../src/screens/CatalogScreen', () => ({ CatalogScreen: () => null }));
vi.mock('../src/screens/ShopScreen', () => ({ ShopScreen: () => null }));
vi.mock('../src/screens/OpenBooking', () => ({ OpenBooking: () => null }));
vi.mock('../src/screens/BookingScreen', () => ({ BookingScreen: () => null }));
vi.mock('../src/screens/PushVisit', () => ({ PushVisit: () => null }));
vi.mock('../src/screens/voucher/BuyVoucher', () => ({ BuyVoucher: () => null }));
vi.mock('../src/screens/voucher/VoucherOrderScreen', () => ({ VoucherOrderScreen: () => null }));

let root: ReturnType<typeof createRoot>;
async function mount(tag: string) {
  vi.resetModules();
  const options = Intl.DateTimeFormat().resolvedOptions();
  const device = vi
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockReturnValue({ ...options, locale: tag });
  const { default: App } = await import('../src/App');
  device.mockRestore();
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

  await act(async () => root.render(createElement(App)));
}
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
const visits = () => act(async () => vi.mocked(TabBar).mock.calls.at(-1)![0].onSelect('visits'));

const language = () => vi.mocked(TabBar).mock.calls.at(-1)![0].t.language;
it.each([
  ['zz-ZZ', 'pl'],
  ['uk-UA', 'uk'],
  ['ru-BY', 'ru'],
  ['pl-PL', 'pl'],
  ['en-GB', 'en'],
] as const)('starts the guest interface in the expected language for %s', async (tag, expected) => {
  await mount(tag);
  expect(language()).toBe(DICTIONARIES[expected].language);
});

it('switches immediately and restores the saved profile language over the device language', async () => {
  vi.mocked(tokenStore.get).mockResolvedValue('saved');
  const pending = Promise.withResolvers<Response>();
  const person = { id: 'a', locale: 'en' };
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(person))
    .mockReturnValueOnce(pending.promise);
  vi.stubGlobal('fetch', request);
  await mount('en-GB');
  await visits();
  expect(language()).toBe(DICTIONARIES.en.language);
  await act(async () => vi.mocked(Button).mock.calls.at(-1)![0].onPress());
  const ukrainian = vi
    .mocked(Pressable)
    .mock.calls.find(([props]) => props.accessibilityLabel === 'UA · Українська')!;
  await act(async () => ukrainian[0].onPress!({} as never));
  expect(language()).toBe(DICTIONARIES.uk.language);
  expect(vi.mocked(Button).mock.calls.at(-1)![0].label).toBe('UA ▾');
  expect(request).toHaveBeenLastCalledWith(
    expect.stringContaining('/v1/client/me'),
    expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ locale: 'uk' }) }),
  );
  const saved = { ...person, ...JSON.parse(String(request.mock.calls.at(-1)![1]!.body)) };
  await act(async () => pending.resolve(Response.json(saved)));
  await act(async () => root.unmount());
  vi.mocked(TabBar).mockClear();
  request.mockResolvedValueOnce(Response.json(saved));
  await mount('ru-BY');
  expect(language()).toBe(DICTIONARIES.uk.language);
});
