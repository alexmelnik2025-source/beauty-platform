import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, Switch, TextInput, Text } from 'react-native';
import {
  ApiError,
  ClientApi,
  type ClientLoyaltyCard,
  type ClientWaitlistEntry,
  type PublicLocation,
  type FavoriteSalon,
} from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { WaitlistPanel } from '../src/screens/WaitlistPanel';
import { WaitlistOfferCard } from '../src/screens/WaitlistOfferCard';
import { BonusesView } from '../src/screens/BonusesView';
import { FavoritesView } from '../src/screens/FavoritesView';

jest.mock('react-native', () => ({
  Platform: { OS: 'android', select: (choices: { default: unknown }) => choices.default },
  Keyboard: { dismiss: jest.fn() },
  StyleSheet: { create: (s: unknown) => s },
  ScrollView: ({ children }: { children: ReactNode }) => children,
  View: ({ children }: { children: ReactNode }) => children,
  Text: jest.fn(() => null),
  TextInput: jest.fn(() => null),
  Pressable: jest.fn(() => null),
  Switch: jest.fn(() => null),
}));
jest.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../src/screens/ReferralCard', () => ({ ReferralCard: () => null }));
jest.mock('../src/screens/BirthdayRow', () => ({ BirthdayRow: () => null }));
jest.mock('../src/OpenNow', () => ({ OpenNow: () => null }));

let root: ReturnType<typeof createRoot>;
const api = new ClientApi('', { get: async () => null, set: async () => {} });
beforeEach(() => {
  jest.clearAllMocks();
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
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const t = DICTIONARIES.en;
const controls = () => jest.mocked(Pressable).mock.calls.map(([p]) => p);
const button = (prefix: string) =>
  controls().findLast((p) => p.accessibilityLabel?.startsWith(prefix))!;
const press = (prefix: string) =>
  act(async () => {
    button(prefix).onPress!(null!);
  });
const input = () => jest.mocked(TextInput).mock.lastCall![0];
const panel = (locale: 'en' | 'pl' = 'en') =>
  act(async () =>
    root.render(
      createElement(WaitlistPanel, {
        api,
        locale,
        t: DICTIONARIES[locale],
        salon: { slug: 'studio' } as PublicLocation,
        serviceId: 'cut',
        signedIn: true,
        duration: 30,
        days: new Map([['2027-01-15', { durationMinutes: 30, slots: [] }]]),
      }),
    ),
  );
async function open() {
  await panel();
  await press(t.waitlist.open);
}
it('exposes the selected start time to native screen readers', async () => {
  await open();
  await act(async () => jest.mocked(Switch).mock.lastCall![0].onValueChange!(true));
  await press('From');
  expect(button('From 12:00').accessibilityState?.selected).toBe(true);
  expect(button('From 12:30').accessibilityState?.selected).toBe(false);
});
it('translates the required name hint on a live language change', async () => {
  await open();
  await press(t.waitlist.wait);
  expect(input().accessibilityHint).toBe(t.waitlist.nameNeeded);
  await panel('pl');
  expect(input().accessibilityHint).toBe(DICTIONARIES.pl.waitlist.nameNeeded);
});
async function failedJoin(error: Error) {
  const send = jest.spyOn(api, 'joinWaitlist').mockRejectedValue(error);
  await open();
  await act(async () => input().onChangeText!('Anna'));
  await press(t.waitlist.wait);
  expect(send).toHaveBeenCalledTimes(1);
  await panel('pl');
  return send;
}
it('translates a rejection on the affected day', async () => {
  await failedJoin(new ApiError(409, 'full', 'SLOTS_AVAILABLE'));
  expect(button(DICTIONARIES.pl.waitlist.wait).accessibilityHint).toBe(
    DICTIONARIES.pl.waitlist.slotsAvailable,
  );
});
it('translates offline feedback', async () => {
  await failedJoin(new TypeError('offline'));
  expect(jest.mocked(Text).mock.lastCall![0].children).toBe(DICTIONARIES.pl.error.network);
});
it('retries once in the current language', async () => {
  const send = await failedJoin(new TypeError('offline'));
  jest.spyOn(api, 'waitlist').mockResolvedValue({ items: [] });
  await act(async () => {
    const retry = button(DICTIONARIES.pl.retry);
    retry.onPress!(null!);
    retry.onPress!(null!);
  });
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.lastCall![1].locale).toBe('pl');
});

const names = ['Studio A', 'Studio B'];
const labels = () => controls().map((p) => p.accessibilityLabel);
it('identifies each salon in native offer actions', async () => {
  await act(async () =>
    root.render(
      names.map((name) =>
        createElement(WaitlistOfferCard, {
          key: name,
          api,
          t,
          locale: 'en',
          entry: {
            id: name,
            salon: { name, timezone: 'Europe/Warsaw' },
            offer: {
              date: '2027-01-15',
              time: '12:00',
              expiresAt: new Date(Date.now() + 600000).toISOString(),
            },
          } as ClientWaitlistEntry,
          onResult: jest.fn(),
          onSessionEnded: jest.fn(),
        }),
      ),
    ),
  );
  expect(labels()).toEqual(
    names.flatMap((name) =>
      ['Confirm', 'Decline'].map((action) => expect.stringContaining(action + ': ' + name)),
    ),
  );
});
it('identifies each salon in native bonus history and detail buttons', async () => {
  const items = names.map(
    (name) =>
      ({
        organization: { id: name, name },
        enabled: true,
        currency: 'PLN',
        balance: 20,
        coupons: [],
        bookingSlug: null,
        mode: 'points',
        lifetimeEarned: 20,
        next: null,
        rewards: [],
        tier: null,
        earning: {
          stampsPerVisit: 0,
          pointsPerUnit: 1,
          spendUnitGrosze: 1000,
          minSpendGrosze: 0,
          pointsValidityDays: null,
        },
        history: [
          {
            id: 'one',
            points: 20,
            type: 'earn',
            balanceAfter: 20,
            serviceName: null,
            expiresAt: null,
            createdAt: '2026-12-01',
          },
        ],
        bonuses: [
          {
            name: 'Gift',
            staffNames: [],
            weekdays: [],
            multiplier: 2,
            extraPoints: 0,
            withinDays: null,
          },
        ],
      }) satisfies ClientLoyaltyCard,
  );
  // Each salon has its own page.
  for (const [i, name] of names.entries()) {
    jest.mocked(Pressable).mockClear();
    await act(async () =>
      root.render(
        createElement(BonusesView, {
          t,
          locale: 'en',
          items,
          onBook: jest.fn(),
          page: { organizationId: items[i]!.organization.id },
          onPage: jest.fn(),
        }),
      ),
    );
    expect(labels()).toEqual(
      expect.arrayContaining([t.catalog.more + ': ' + name, t.bonuses.showHistory + ': ' + name]),
    );
    expect(labels().join()).not.toContain(names[1 - i]);
  }
});
it('identifies each favorite in native disclosure buttons', async () => {
  const items = names.map(
    (name) =>
      ({
        name,
        slug: name,
        bookable: false,
        city: 'Warsaw',
        addressLine: '',
        postalCode: '',
      }) as FavoriteSalon,
  );
  await act(async () =>
    root.render(
      createElement(FavoritesView, {
        t,
        locale: 'en',
        items,
        onBook: jest.fn(),
        onOpen: jest.fn(),
        onRemove: async () => {},
      }),
    ),
  );
  expect(labels().filter((label) => label?.startsWith(t.catalog.more))).toEqual(
    names.map((name) => t.catalog.more + ': ' + name),
  );
  const first = t.catalog.more + ': ' + names[0];
  await press(first);
  expect(button(first).accessibilityState?.expanded).toBe(true);
  expect(labels()).toContain(t.favorites.remove + ': ' + names[0]);
  expect(labels()).not.toContain(t.favorites.remove + ': ' + names[1]);
});
