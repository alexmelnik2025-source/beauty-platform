import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, Profiler, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ApiError, type ClientApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { SalonScreen } from '../src/screens/SalonScreen';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { MarketCard } from '../src/screens/market/MarketCard';
import { Heading, ErrorText } from '../src/ui';

jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  Text: () => null,
  ActivityIndicator: () => null,
  RefreshControl: () => null,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: () => null,
  Pressable: () => null,
  LoadingCards: () => null,
  Heading: jest.fn(() => null),
  ErrorText: jest.fn(() => null),
  useProductSurface: () => false,
}));
jest.mock('../src/storage', () => ({ catalogLanguagesStore: { get: async () => [] } }));
jest.mock('../src/screens/VisitScreen', () => ({}));
jest.mock('../src/SalonMap', () => ({}));
jest.mock('../src/screens/ShopScreen', () => ({}));
jest.mock('../src/screens/ProfileSettings', () => ({ ProfileSettings: () => null }));
jest.mock('../src/screens/profile/ProfileIcon', () => ({ ProfileIcon: () => null }));

let root: Root;
let warn: jest.SpiedFunction<typeof console.warn>;
let error: jest.SpiedFunction<typeof console.error>;
const commit = jest.fn();
const onSessionEnded = jest.fn();
const onViewed = jest.fn();
const onRefresh = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  warn = jest.spyOn(console, 'warn');
  error = jest.spyOn(console, 'error');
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
afterEach(() => {
  try {
    act(() => root.unmount());
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  } finally {
    jest.restoreAllMocks();
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  }
});

function show(screen: ReactNode) {
  return act(async () => root.render(h(Profiler, { id: 'screen', onRender: commit }, screen)));
}

function account(api: ClientApi, page: 'visits' | 'profile' | 'wallet') {
  return h(VisitsScreen, {
    api,
    t,
    locale: 'pl',
    section: page === 'visits' ? 'visits' : 'profile',
    initialWallet: page === 'wallet' ? 'bonuses' : undefined,
    person: { id: 'client', email: 'client@example.test', locale: 'pl', receiveVisitSummary: true },
    favoritesVersion: 0,
    onSessionEnded,
    onAppearance: () => {},
    onDeleteAccount: () => {},
    onLocale: jest.fn(),
    onBook: jest.fn(),
    onOpenSalon: jest.fn(),
    onSignOut: async () => {},
    onVoucherOrder: jest.fn(),
    onBuyVoucher: jest.fn(),
  });
}

const salon = {
  slug: 'studio',
  name: 'Studio',
  services: [],
  staff: [],
  categories: [],
  languages: [],
};
const product = {
  id: 'oil',
  name: 'Oil',
  offers: [
    {
      productId: 'one',
      salon,
      priceGrosze: 1000,
      currency: 'PLN',
      available: true,
    },
  ],
};

for (const outcome of ['success', 'failure']) {
  it.each([
    { page: 'salon', transition: 'unmount' },
    { page: 'Market', transition: 'unmount' },
    { page: 'visits', transition: 'unmount' },
    { page: 'wallet', transition: 'unmount' },
    { page: 'profile', transition: 'unmount' },
    { page: 'visits', transition: 'section change' },
    { page: 'wallet', transition: 'section change' },
  ] as const)(
    'ignores a late ' + outcome + ' from $page after $transition',
    async ({ page, transition }) => {
      // The transport can still settle even if the screen requested cancellation.
      const pending = Promise.withResolvers<unknown>();
      const read = jest.fn((_id?: string, _options?: { signal: AbortSignal }) => pending.promise);
      const client = {
        signedIn: true,
        salon: read,
        freeToday: async () => ({ staffIds: [] }),
        salonProducts: async () => ({ products: [] }),
        shopProduct: read,
        loyalty: read,
        appointments: (scope: string) =>
          page === 'visits' && scope === 'upcoming' ? read() : Promise.resolve({ items: [] }),
        waitlist: async () => ({ items: [] }),
        clientContact: page === 'profile' ? read : async () => ({ name: 'Current' }),
      };
      const api = client as unknown as ClientApi;
      if (page === 'salon') {
        await show(
          h(SalonScreen, {
            api,
            t,
            locale: 'pl',
            slug: salon.slug,
            name: salon.name,
            signedIn: false,
            onViewed,
            onBack: jest.fn(),
            onBook: jest.fn(),
            onBonuses: jest.fn(),
            onBuyVoucher: jest.fn(),
            onFavoriteChanged: jest.fn(),
            onOpenSalon: jest.fn(),
          }),
        );
      } else if (page === 'Market') {
        await show(
          h(MarketCard, {
            api,
            t,
            locale: 'pl',
            id: product.id,
            soldOut: new Set<string>(),
            onRefresh,
            onBack: jest.fn(),
            initialOfferId: '',
            basket: new Map(),
            saved: false,
            onSave: jest.fn(),
            onAdd: jest.fn(),
            onDelivery: jest.fn(),
            onOpenSalon: jest.fn(),
          }),
        );
      } else {
        await show(account(api, page));
      }
      expect(read).toHaveBeenCalledTimes(1);
      const signal = read.mock.calls[0]?.[1]?.signal;
      if (page === 'salon' || page === 'Market') expect(signal?.aborted).toBe(false);

      // Also reuse VisitsScreen across sections to expose stale writes to shared state.
      const next = page === 'visits' ? 'profile' : 'visits';
      jest.mocked(Heading).mockClear();
      if (transition === 'unmount') await show(null);
      await show(account(api, next));
      expect(jest.mocked(Heading).mock.calls.at(-1)?.[0].children).toBe(
        next === 'profile' ? t.visits.profile : t.visits.title,
      );
      if (signal) expect(signal.aborted).toBe(true);
      commit.mockClear();
      await act(async () => {
        if (outcome === 'failure') {
          if (page === 'profile') client.signedIn = false;
          pending.reject(new ApiError(404, 'Gone'));
        } else {
          pending.resolve(
            {
              salon,
              Market: product,
              visits: { items: [] },
              wallet: { items: [] },
              profile: { name: 'Previous' },
            }[page],
          );
        }
      });
      expect(commit).not.toHaveBeenCalled();
      expect(ErrorText).not.toHaveBeenCalled();
      expect(onViewed).not.toHaveBeenCalled();
      expect(onRefresh).not.toHaveBeenCalled();
      expect(onSessionEnded).not.toHaveBeenCalled();
    },
  );
}
