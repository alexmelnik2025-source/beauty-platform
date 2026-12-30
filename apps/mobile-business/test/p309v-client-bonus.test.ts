import { createElement, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi, type LoyaltyAccount } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ClientBonusSection } from '../src/screens/ClientBonusSection';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useState: vi.fn(react.useState) };
});
const { button, draft } = vi.hoisted(() => ({
  button: vi.fn((_props: { label: string; onPress: () => void }) => null),
  draft: vi.fn(),
}));
vi.mock('../src/ui', async (original) => ({
  ...(await original<object>()),
  Button: button,
}));
vi.mock('../src/formDrafts', () => ({ useFormDraft: draft }));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const t = DICTIONARIES.ru;
const account: LoyaltyAccount = {
  customer: { id: 'client', name: 'Anna' },
  mode: 'points',
  tier: null,
  balance: 5.25,
  lifetimeEarned: 10,
  coupons: [],
  transactions: [],
};
afterEach(() => vi.clearAllMocks());

function render(data: unknown, editing = false) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'loyaltyAccount');
  const write = vi.spyOn(api, 'adjustLoyaltyBalance');
  const onAccount = vi.fn();
  const setDraft = vi.fn();
  draft.mockReturnValue([editing ? { points: '2', reason: 'Correction' } : null, setDraft]);
  vi.mocked(useState).mockReturnValueOnce([true, vi.fn()]);
  renderToStaticMarkup(
    createElement(ClientBonusSection, {
      api,
      t,
      locale: 'ru',
      customerId: 'client',
      timeZone: 'Europe/Warsaw',
      salon: {
        orgId: 'org',
        orgName: 'Org',
        locationId: 'loc',
        locationName: 'Salon',
        role: 'owner',
        city: 'Warsaw',
        currency: 'PLN',
      },
      account: data as LoyaltyAccount,
      onAccount,
    }),
  );
  const find = (label: string) => button.mock.calls.find(([p]) => p.label === label)?.[0];
  return { read, write, onAccount, find, setDraft };
}

it.each([
  { coupons: null },
  { transactions: undefined },
  {
    transactions: [{ id: 'tx', type: 'adjust', points: 2, balanceAfter: 5, createdAt: 'invalid' }],
  },
  { balance: null },
])('offers a read-only retry for an incomplete account %j', async (patch) => {
  const { find, read, write, onAccount } = render({ ...account, ...patch });
  expect(find(t.clients.bonus.adjustOpen)).toBeUndefined();
  read.mockResolvedValue(account);
  find(t.day.refresh)!.onPress();
  await vi.waitFor(() => expect(onAccount).toHaveBeenCalledWith(account));
  expect(write).not.toHaveBeenCalled();
});

it('keeps the pending adjustment when both the write response and verification are incomplete', async () => {
  const { find, read, write, onAccount, setDraft } = render(account, true);
  write.mockResolvedValue({ balance: 7.25 } as LoyaltyAccount);
  read.mockResolvedValue({ balance: 7.25 } as LoyaltyAccount);
  find(t.clients.bonus.adjust)!.onPress();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  expect(onAccount).not.toHaveBeenCalled();
  expect(setDraft).toHaveBeenCalledTimes(1);
  expect(setDraft).toHaveBeenCalledWith(
    expect.objectContaining({ check: expect.objectContaining({ points: 2 }) }),
  );
  expect(write).toHaveBeenCalledTimes(1);
});
