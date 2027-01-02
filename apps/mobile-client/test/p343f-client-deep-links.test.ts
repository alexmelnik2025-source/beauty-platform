import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../src/App';
import { BookingScreen } from '../src/screens/BookingScreen';
import { OpenBooking } from '../src/screens/OpenBooking';
import { SalonScreen } from '../src/screens/SalonScreen';
import { SpecialistScreen } from '../src/screens/SpecialistScreen';
import { bookingUrl, specialistUrl, type ClientPerson, type PublicLocation } from '../src/api';
import { WEB_URL } from '../src/config';
import { DICTIONARIES } from '../src/i18n';
import { referralShare } from '../src/referral';
import { shareMessage, shareSalon, visitShareMessage } from '../src/share';
import { directionsUrl } from '../src/salon';
import { voucherShare } from '../src/voucherBuy';

vi.mock('../src/config', () => ({
  WEB_URL: 'https://booking.example',
  API_URL: 'https://api.example',
}));
let receive: (event: { url: string }) => void;
let initial: string | null;
vi.mock('expo-secure-store', () => ({ getItem: () => null }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  Linking: {
    getInitialURL: async () => initial,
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
vi.mock('../src/screens/OpenBooking', () => ({ OpenBooking: vi.fn(() => null) }));
vi.mock('../src/screens/BookingScreen', () => ({ BookingScreen: vi.fn(() => null) }));
vi.mock('../src/screens/PushVisit', () => ({ PushVisit: () => null }));
vi.mock('../src/screens/voucher/BuyVoucher', () => ({ BuyVoucher: () => null }));
vi.mock('../src/screens/voucher/VoucherOrderScreen', () => ({ VoucherOrderScreen: () => null }));

let root: ReturnType<typeof createRoot>;
async function mount(url: string | null = null) {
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
  initial = url;
  await act(async () => root.render(createElement(App)));
}
afterEach(async () => {
  await act(async () => root.unmount());

  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
const serviceId = 'c0ffee00-1234-4321-8765-123456789abc';
const staffId = 'aaaabbbb-aaaa-4444-8888-222233334444';
const booking = () => vi.mocked(BookingScreen).mock.calls.at(-1)![0];
const salon = () => vi.mocked(SalonScreen).mock.calls.at(-1)![0];
const open = (url: string) => act(async () => receive({ url }));

it('keeps the shared service through sign-in and opens a fresh invitation afterwards', async () => {
  const url =
    bookingUrl(WEB_URL, 'pl', 'studio') +
    `?service=${serviceId}&utm_source=qr&staff=${staffId}&visit=ignored`;
  const copy = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  await expect(
    shareSalon(shareMessage(DICTIONARIES.pl.salon.shareText, 'Studio', url), { copy }),
  ).resolves.toBe('copied');
  expect(copy).toHaveBeenCalledExactlyOnceWith(url);
  await mount(copy.mock.calls[0]![0]);
  const loading = vi.mocked(OpenBooking).mock.calls.at(-1)![0];
  expect(loading.slug).toBe('studio');
  await act(async () => loading.onLoaded({ slug: 'studio' } as PublicLocation));
  expect(booking().person).toBeUndefined();
  expect(booking().preset).toEqual({ serviceId, staffId });
  const person = { id: 'client', locale: 'pl' } as ClientPerson;
  await act(async () => booking().onSignedIn(person));
  expect(booking()).toMatchObject({
    person,
    salon: { slug: 'studio' },
    preset: { serviceId, staffId },
  });

  const invite = referralShare(
    { code: 'ANNA7K2M', friendPercent: 15, rewardGrosze: 2000, friends: [] },
    'Friends',
    bookingUrl(WEB_URL, 'pl', 'friends'),
    'pl',
  );
  const webShare = vi
    .fn<NonNullable<import('../src/share').ShareTools['webShare']>>()
    .mockResolvedValue(undefined);
  await expect(shareSalon(invite, { webShare }, 'message')).resolves.toBe('shared');
  const sent = webShare.mock.calls[0]![0];
  expect(sent.text).toContain('ANNA7K2M');
  expect(sent.url).toBe('https://booking.example/pl/b/friends');
  await open(sent.url!);
  expect(salon()).toMatchObject({ slug: 'friends', signedIn: true });
});

it('a specialist’s own link opens their page, and "back" their salon', async () => {
  await mount(specialistUrl(WEB_URL, 'pl', 'studio', { handle: 'nazar', staffId }));
  const page = vi.mocked(SpecialistScreen).mock.calls.at(-1)![0];
  expect(page).toMatchObject({ slug: 'studio', who: 'nazar', signedIn: false });
  expect(OpenBooking).not.toHaveBeenCalled();
  await act(async () => page.onBook('studio', 'Studio', { serviceId, staffId }));
  expect(vi.mocked(OpenBooking).mock.calls.at(-1)![0].slug).toBe('studio');
  await open(WEB_URL + '/s/studio?utm_source=qr&staff=' + staffId);
  const again = vi.mocked(SpecialistScreen).mock.calls.at(-1)![0];
  expect(again.who).toBe(staffId);
  await act(async () => again.onBack());
  expect(salon().slug).toBe('studio');
});

it('ignores empty, broken and foreign links without replacing the guest salon', async () => {
  await mount('beauty-client://s/studio');
  expect(salon()).toMatchObject({ slug: 'studio', signedIn: false });
  for (const url of [
    '',
    '   ',
    WEB_URL + '/pl/b/?service=' + serviceId,
    WEB_URL + '/s/%E0%A4',
    'https://booking.example.other.test/pl/b/other?service=' + serviceId,
    'https://elsewhere.example/s/other?next=' + encodeURIComponent(WEB_URL + '/s/next'),
  ]) {
    await open(url);
    expect(salon().slug).toBe('studio');
    expect(OpenBooking).not.toHaveBeenCalled();
  }
  await open(WEB_URL + '/s/next?service=&staff=&invite=ANNA7K2M');
  expect(salon()).toMatchObject({ slug: 'next', signedIn: false });
});

it('shares directions for a visit and no URL for the next gift card in the same browser', async () => {
  const url = directionsUrl(
    { name: 'Studio', addressLine: 'Długa 1', postalCode: '00-001', city: 'Warszawa' },
    'web',
  );
  const visit = visitShareMessage(
    DICTIONARIES.pl.visit.shareText,
    {
      salon: 'Studio',
      service: 'Cut',
      staff: 'Eva',
      day: 'Monday',
      time: '12:30',
      address: 'Długa 1',
    },
    url,
  );
  const gift = voucherShare(
    {
      id: 'gift',
      salonName: 'Studio',
      code: 'JQXVKCDZ',
      amountGrosze: 20000,
      balanceGrosze: 20000,
      currency: 'PLN',
      validUntil: '2027-12-27',
      status: 'active',
      soldDate: '2026-12-27',
      orderId: 'order',
      gift: null,
      canGive: true,
      uses: [],
    },
    'pl',
  );
  const webShare = vi.fn().mockResolvedValue(undefined);
  for (const content of [visit, gift])
    await expect(shareSalon(content, { webShare }, 'message')).resolves.toBe('shared');
  expect(webShare.mock.calls).toStrictEqual([
    [{ title: 'Studio', text: expect.stringContaining(url), url }],
    [{ title: gift.title, text: expect.stringContaining('JQXV KCDZ') }],
  ]);
  await mount('beauty-client://s/current');
  await open(url);
  await open(gift.url);
  expect(salon().slug).toBe('current');
  expect(OpenBooking).not.toHaveBeenCalled();
});
