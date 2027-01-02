import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ClientLoyaltyCard } from '../src/api';
import { referralWords } from '../src/referralWords';
import { ReferralCard } from '../src/screens/ReferralCard';
import { shareTools } from '../src/screens/shareTools';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/screens/shareTools', () => ({ shareTools: vi.fn() }));
const actions = new Map<string, () => void>();
vi.mock('../src/ui', () => ({
  colors: {},
  Card: ({ children }: { children: ReactNode }) => children,
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    actions.set(label, onPress);
    return label;
  },
}));

function render(overrides: Record<string, unknown>, bookingSlug = 'studio') {
  actions.clear();
  const card = {
    organization: { id: 'gestalt', name: 'GESTALT Barbershop' },
    bookingSlug,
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
    referral: {
      code: 'ANNA7K2M',
      friendPercent: 15,
      rewardGrosze: 2000,
      friends: [],
      ...overrides,
    },
  } satisfies ClientLoyaltyCard;
  return renderToStaticMarkup(createElement(ReferralCard, { card, locale: 'pl' }));
}

const w = referralWords.pl;
it.each([undefined, null, 'invalid'])('keeps the code usable with friends = %j', (friends) => {
  const html = render({ friends });
  expect(html).toContain('ANNA7K2M');
  expect(html).toContain(w.copy);
  expect(html).not.toContain(w.friends);
});

const friend = { status: 'waiting', firstName: 'Anna', date: '2026-12-28', rewardGrosze: 0 };
it('keeps valid visits alongside missing entries', () => {
  expect(render({ friends: [null, friend] })).toContain('Anna');
});
it('does not present an unknown visit status as a pending booking', () => {
  expect(render({ friends: [{ ...friend, status: null }] })).not.toContain(w.waiting);
});
it('uses the anonymous label for a malformed first name', () => {
  expect(render({ friends: [{ ...friend, firstName: 42 }] })).toContain(w.friend);
});

it.each([undefined, '   ', 42])('does not offer an invitation with code %j', (code) => {
  const html = render({ code });
  expect(html).not.toContain(w.copy);
  expect(html).not.toContain(w.share);
});
it('keeps existing visits visible when the code is missing', () => {
  const html = render({ code: null, friends: [friend] });
  expect(html).toContain('Anna');
  expect(html).not.toContain(w.copy);
});
it('keeps copy available without sharing a blank booking link', () => {
  const html = render({}, '  ');
  expect(html).toContain(w.copy);
  expect(html).not.toContain(w.share);
});

it('prevents a second clipboard write during share fallback and allows retry', async () => {
  const copy = vi.fn(async (_text: string) => {});
  vi.mocked(shareTools).mockReturnValue({ copy });
  render({});
  actions.get(w.share)!();
  actions.get(w.copy)!();
  expect(copy).toHaveBeenCalledTimes(1);
  expect(copy).toHaveBeenCalledWith(expect.stringContaining('ANNA7K2M'));
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  actions.get(w.copy)!();
  expect(copy).toHaveBeenLastCalledWith('http://localhost:3000/pl/b/studio?ref=ANNA7K2M');
});
