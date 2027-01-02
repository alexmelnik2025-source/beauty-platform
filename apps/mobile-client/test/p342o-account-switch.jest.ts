import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement, type ComponentProps, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../src/App';
import type { ClientPerson } from '../src/api';
import { SignInForm } from '../src/screens/SignInScreen';
import { VisitsScreen } from '../src/screens/VisitsScreen';
import { TabBar } from '../src/TabBar';
import { HomeScreen } from '../src/screens/HomeScreen';
import { ShopScreen } from '../src/screens/ShopScreen';
import { ReviewCard } from '../src/ReviewCard';
import { FieldInput } from '../src/ui';
import { useSharedBasket } from '../src/screens/market/useSharedBasket';
import { quantityOf } from '../src/screens/market/sharedBasket';
import { recentOwner } from '../src/recentOwner';
import { recentSalonsStore, tokenStore } from '../src/storage';

jest.mock('../src/screens/home/HomeVisit', () => ({ HomeVisit: () => null }));
jest.mock('../src/push', () => ({ useClientPush: () => {} }));
jest.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    getItemAsync: async (key: string) => values.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => {
      values.set(key, value);
    },
    deleteItemAsync: async (key: string) => {
      values.delete(key);
    },
  };
});
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Platform: { OS: 'ios' },
  AppState: {
    currentState: 'active',
    addEventListener: () => ({ remove: () => {} }),
  },
  Pressable: () => null,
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
jest.mock('../src/ui', () => ({
  colors: {},
  FieldInput: jest.fn(() => null),
  Button: () => null,
  ErrorText: () => null,
  LoadingCards: () => null,
  MarketRootContext: jest.requireActual<typeof import('react')>('react').createContext(null),
}));
jest.mock('../src/ClientTabPager', () => ({
  ClientTabPager: ({ children }: { children: Record<string, ReactNode> }) => {
    const React = jest.requireActual<typeof import('react')>('react');
    return React.createElement(
      React.Fragment,
      null,
      children.home,
      children.visits,
      children.market,
      children.profile,
    );
  },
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
jest.mock('../src/screens/HomeScreen', () => ({ HomeScreen: jest.fn(() => null) }));
jest.mock('../src/screens/CatalogScreen', () => ({ CatalogScreen: () => null }));
jest.mock('../src/screens/ShopScreen', () => ({ ShopScreen: jest.fn(() => null) }));

const salon = { slug: 'first-salon', name: 'First salon' };
const home = () => jest.mocked(HomeScreen).mock.calls.at(-1)![0];
const input = () => jest.mocked(FieldInput).mock.calls.at(-1)![0];
const originalFetch = globalThis.fetch;
let root: ReturnType<typeof createRoot>;
const tab = () => jest.mocked(TabBar).mock.calls.at(-1)![0];
const account = () => jest.mocked(VisitsScreen).mock.calls.at(-1)![0];

async function switchAccount() {
  await act(async () => tab().onSelect('profile'));
  expect(account().person.id).toBe('first');
  await act(async () => {
    await account().onSignOut();
  });
  expect(await tokenStore.get()).toBeNull();
  const form = jest.mocked(SignInForm).mock.calls.at(-1)![0];
  await act(async () =>
    form.onSignedIn(await form.api.verifyCode('second@example.test', '123456', 'pl')),
  );
  expect(account().person.id).toBe('second');
}
const snapshots: { id?: string; first: number; second: number }[] = [];
beforeEach(async () => {
  jest.clearAllMocks();
  snapshots.length = 0;
  jest
    .mocked(ShopScreen as (props: ComponentProps<typeof ShopScreen>) => ReactNode)
    .mockImplementation(function Basket({ api, personId, onSessionEnded }) {
      const state = useSharedBasket(
        api,
        personId,
        () => [],
        () => {},
        onSessionEnded,
      );
      snapshots.push({
        id: personId,
        first: quantityOf(state?.basket, 'first'),
        second: quantityOf(state?.basket, 'second'),
      });
      return null;
    });
  jest
    .mocked(VisitsScreen as (props: ComponentProps<typeof VisitsScreen>) => ReactNode)
    .mockImplementation(({ section, api, person, t, locale }) =>
      section === 'visits'
        ? createElement(ReviewCard, { api, t, locale, visitId: person.id, staffName: 'Staff' })
        : null,
    );

  await tokenStore.set('first');
  // Every test starts with a device no client has signed in on yet.
  await recentOwner.release();
  await recentSalonsStore.set([salon]);
  globalThis.fetch = async (url, init) => {
    const path = String(url).split('/v1/client/')[1];
    const owner = new Headers(init?.headers).get('authorization')?.split(' ')[1];
    if (path === 'me') return Response.json({ id: owner, locale: 'pl' });
    if (path === 'auth/logout') return new Response(null, { status: 204 });
    if (path === 'auth/verify')
      return Response.json({ token: 'second', person: { id: 'second', locale: 'pl' } });
    if (path === 'market/basket')
      return Response.json({
        parts: [],
        revision: 1,
        totalGrosze: 0,
        calculation: null,
        unavailable: [{ marketOfferId: owner, quantity: 2 }],
      });
    if (path === 'appointments/' + owner + '/review')
      return Response.json({ canReview: true, review: null });
    throw new Error(path);
  };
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
  await act(async () => root.render(createElement(App)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  globalThis.fetch = originalFetch;
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

describe('recent salons after signing in as someone else', () => {
  beforeEach(async () => {
    expect(home().recent).toEqual([salon]);
    await switchAccount();
    await act(async () => tab().onSelect('home'));
    expect(home().visible).toBe(true);
  });

  it('hides the previous client’s salons without a manual clear', async () => {
    expect(home().recent).toEqual([]);
    expect(await recentSalonsStore.get()).toEqual([]);
  });
});

it.each([
  ['first', [salon]],
  ['second', []],
])(
  'after the session ends on its own, %s sees only their own recent salons',
  async (id, recent) => {
    await act(async () => tab().onSelect('profile'));
    const { api, onSessionEnded } = account();
    const answer = globalThis.fetch;
    globalThis.fetch = async () => Response.json({}, { status: 401 });
    await act(async () => {
      await expect(api.me()).rejects.toMatchObject({ status: 401 });
      onSessionEnded();
    });
    globalThis.fetch = answer;
    // The device has no session, but its history may still belong to the same client.
    expect(jest.mocked(SignInForm)).toHaveBeenCalled();
    const form = jest.mocked(SignInForm).mock.calls.at(-1)![0];
    await act(async () => form.onSignedIn({ id, locale: 'pl' } as ClientPerson));
    await act(async () => tab().onSelect('home'));
    expect(home().recent).toEqual(recent);
    expect(await recentSalonsStore.get()).toEqual(recent);
  },
);

it.each([
  ['first', [salon]],
  ['second', []],
])(
  'after a restart without a session, %s sees only their own recent salons',
  async (id, recent) => {
    // The session ended while the app was closed: nothing in memory knows the previous client.
    await tokenStore.set(null);
    await act(async () => root.render(createElement(App, { key: 'restarted' })));
    await act(async () => tab().onSelect('profile'));
    const form = jest.mocked(SignInForm).mock.calls.at(-1)![0];
    await act(async () => form.onSignedIn({ id, locale: 'pl' } as ClientPerson));
    await act(async () => tab().onSelect('home'));
    expect(home().recent).toEqual(recent);
    expect(await recentSalonsStore.get()).toEqual(recent);
  },
);

it('keeps an explicit clear after another sign-in', async () => {
  expect(home().recent).toEqual([salon]);
  await act(async () => home().onClear());
  await switchAccount();
  await act(async () => tab().onSelect('home'));
  expect(home().recent).toEqual([]);
  expect(await recentSalonsStore.get()).toEqual([]);
});

it('drops an unsent review and replaces the basket while tabs stay mounted', async () => {
  await act(async () => tab().onSelect('market'));
  expect(snapshots.at(-1)).toEqual({ id: 'first', first: 2, second: 0 });
  await act(async () => tab().onSelect('visits'));
  await act(async () => input().onChangeText?.('private draft'));
  expect(input().value).toBe('private draft');
  jest.mocked(FieldInput).mockClear();
  await switchAccount();
  await act(async () => tab().onSelect('visits'));
  expect(input().value).toBe('');
  await act(async () => tab().onSelect('market'));
  expect(snapshots.at(-1)).toEqual({ id: 'second', first: 0, second: 2 });
  expect(snapshots.filter((s) => s.id === 'second').every((s) => s.first === 0)).toBe(true);
});
