import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Text } from 'react-native';
import type { ClientLoyaltyCard } from '../src/api';
import { referralWords } from '../src/referralWords';
import { ReferralCard } from '../src/screens/ReferralCard';
import { Button } from '../src/ui';

jest.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  Clipboard: { setString: jest.fn() },
  View: ({ children }: { children: ReactNode }) => children,
  Text: jest.fn(() => null),
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('../src/ui', () => ({
  Card: ({ children }: { children: ReactNode }) => children,
  Button: jest.fn(() => null),
  colors: {},
}));
let root: ReturnType<typeof createRoot>;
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
it('shows the copy result in the current card language after a locale change', async () => {
  const card = {
    organization: { id: 'gestalt', name: 'GESTALT Barbershop' },
    bookingSlug: null,
    enabled: true,
    mode: 'points',
    currency: 'PLN',
    balance: 65,
    lifetimeEarned: 65,
    earning: {
      stampsPerVisit: 1,
      pointsPerUnit: 0,
      spendUnitGrosze: 10000,
      minSpendGrosze: 0,
      pointsValidityDays: null,
    },
    next: null,
    rewards: [],
    tier: null,
    history: [],
    bonuses: [],
    coupons: [],
    referral: { code: 'ANNA7K2M', friendPercent: 15, rewardGrosze: 2000, friends: [] },
  } satisfies ClientLoyaltyCard;
  await act(async () => root.render(createElement(ReferralCard, { card, locale: 'pl' })));
  await act(async () => jest.mocked(Button).mock.lastCall![0].onPress());
  expect(jest.mocked(Text).mock.lastCall![0].children).toBe(referralWords.pl.copied);
  await act(async () => root.render(createElement(ReferralCard, { card, locale: 'uk' })));
  expect(jest.mocked(Text).mock.lastCall![0].children).toBe(referralWords.uk.copied);
});
