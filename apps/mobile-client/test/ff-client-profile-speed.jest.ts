import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Switch } from 'react-native';
import { ClientApi, type ClientLoyaltyCard } from '../src/api';
import { pl } from '../src/locales/pl';
import { ProfileSettings } from '../src/screens/ProfileSettings';
import { FavoritesView } from '../src/screens/FavoritesView';
import { OpenNow } from '../src/OpenNow';
import { BonusesView } from '../src/screens/BonusesView';
import { Button, Card } from '../src/ui';

jest.mock('../src/OpenNow', () => ({ OpenNow: jest.fn(() => null) }));
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  Text: () => null,
  Switch: jest.fn(() => null),
  View: ({ children }: { children: ReactNode }) => children,
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Disclosure: ({ children }: { children: ReactNode }) => children,
  Button: jest.fn(() => null),
  Pressable: () => null,
  Card: jest.fn(({ children }: { children: ReactNode }) => children),
}));
jest.mock('../src/screens/profile/ProfileIcon', () => ({ ProfileIcon: () => null }));
jest.mock('../src/LanguageRow', () => ({ LanguageRow: () => null }));
jest.mock('../src/myData', () => ({}));
jest.mock('../src/storage', () => ({ tokenStore: { get: async () => null } }));

function mount() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  return createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
}
afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});

it('reuses a confirmed preference on an immediate remount only in the same session', async () => {
  const root = mount();
  const api = new ClientApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const session = jest.spyOn(api, 'sessionId', 'get').mockReturnValue(1);
  const person = {
    id: 'ff',
    email: 'ff@example.test',
    locale: 'pl' as const,
    receiveVisitSummary: false,
  };
  const read = jest.spyOn(api, 'me').mockResolvedValue(person);
  const show = (key: string) =>
    act(async () =>
      root.render(
        createElement(ProfileSettings, {
          key,
          api,
          t: pl,
          locale: 'pl',
          onSessionEnded: jest.fn(),
          onAppearance: () => {},
          onDeleteAccount: () => {},
          onSignOut: async () => {},
          onLocale: () => {},
          busy: new Set<string>(),
          runAction: async () => {},
        }),
      ),
    );
  try {
    await show('overview');
    await show('overview');
    await show('favorites');
    expect(read).toHaveBeenCalledTimes(1);
    expect(jest.mocked(Switch).mock.lastCall![0].value).toBe(false);
    session.mockReturnValue(2);
    read.mockResolvedValue({ ...person, receiveVisitSummary: true });
    await show('next');
    expect(read).toHaveBeenCalledTimes(2);
    expect(jest.mocked(Switch).mock.lastCall![0].value).toBe(true);
    await act(async () => root.render(null));
    await show('later');
    expect(read).toHaveBeenCalledTimes(3);
  } finally {
    await act(async () => root.unmount());
  }
});

it('opens the history in place of the balance card, without drawing that one again', async () => {
  const root = mount();
  const card: ClientLoyaltyCard = {
    organization: { id: 'ff', name: 'Studio' },
    currency: 'PLN',
    balance: 20,
    lifetimeEarned: 30,
    coupons: [],
    history: [
      {
        id: 'a',
        points: 20,
        type: 'earn',
        balanceAfter: 20,
        serviceName: null,
        expiresAt: null,
        createdAt: '2026-12-01',
      },
    ],
    bookingSlug: null,
    enabled: false,
    mode: 'points',
    tier: null,
    bonuses: [],
    next: null,
    rewards: [],
    earning: {
      stampsPerVisit: 0,
      pointsPerUnit: 1,
      spendUnitGrosze: 1000,
      minSpendGrosze: 0,
      pointsValidityDays: null,
    },
  };
  try {
    await act(async () =>
      root.render(
        createElement(BonusesView, { t: pl, locale: 'pl', items: [card], onBook: jest.fn() }),
      ),
    );
    expect(Card).toHaveBeenCalledTimes(1);
    const buttons = jest.mocked(Button).mock.calls.length;
    await act(async () => {
      jest.mocked(Button).mock.lastCall![0].onPress();
    });
    // One more card: the month of the history.
    expect(Card).toHaveBeenCalledTimes(2);
    expect(Button).toHaveBeenCalledTimes(buttons);
  } finally {
    await act(async () => root.unmount());
  }
});

it('keeps hours mounted without rerendering while favorite actions are locked', async () => {
  const root = mount();
  let finish!: () => void;
  const onRemove = jest.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const salon = {
    slug: 'ff',
    name: 'Studio',
    bookable: true,
    city: 'Warszawa',
    postalCode: '',
    state: null,
    addressLine: '',
    addedAt: '2026-12-01',
    timezone: 'Europe/Warsaw',
    todayHours: [],
  };
  try {
    await act(async () =>
      root.render(
        createElement(FavoritesView, {
          t: pl,
          locale: 'pl',
          items: [salon],
          onBook: jest.fn(),
          onOpen: jest.fn(),
          onRemove,
        }),
      ),
    );
    const remove = () => jest.mocked(Button).mock.lastCall![0];
    expect(remove().label).toBe(pl.favorites.remove);
    await act(async () => {
      remove().onPress();
      remove().onPress();
    });
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(remove().busy).toBe(true);
    await act(async () => finish());
    expect(remove().busy).toBe(false);
    expect(OpenNow).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
  }
});
