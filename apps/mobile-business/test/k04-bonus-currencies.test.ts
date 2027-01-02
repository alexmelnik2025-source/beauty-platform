import { expect, it, vi } from 'vitest';
import { BusinessApi, type LoyaltyAccount } from '../src/api';
import { accountIn, inCurrencies, loyaltyMoney } from '../src/loyalty';

const transaction = (id: string) => ({ id }) as LoyaltyAccount['transactions'][number];
const account = {
  currency: 'PLN',
  balance: 36,
  lifetimeEarned: 40,
  transactions: [transaction('pl')],
  tier: null,
  accounts: [
    { currency: 'PLN', balance: 36, lifetimeEarned: 40, transactions: [transaction('pl')] },
    { currency: 'EUR', balance: 12, lifetimeEarned: 12, transactions: [transaction('lt')] },
  ],
} as unknown as LoyaltyAccount;

it('shows the balance of the branch now open, never that of the other currency', () => {
  expect(accountIn(account, 'PLN')).toMatchObject({ currency: 'PLN', balance: 36 });
  expect(accountIn(account, 'EUR')).toMatchObject({
    currency: 'EUR',
    balance: 12,
    lifetimeEarned: 12,
    transactions: [{ id: 'lt' }],
    tier: null,
  });
  expect(accountIn(account, 'CZK')).toMatchObject({
    currency: 'CZK',
    balance: 0,
    transactions: [],
  });
});

it('keeps the answer of an older server as it is', () => {
  const old = { ...account, accounts: undefined };
  expect(accountIn(old, 'EUR')).toBe(old);
});

it('names one number in both currencies, and a single currency as before', () => {
  const text = (currency: string) => loyaltyMoney(20, currency, 'pl');
  expect(inCurrencies(['PLN', 'EUR'], text)).toMatch(/^20\szł \/ 20\s€$/);
  expect(inCurrencies(['PLN'], text)).toBe(text('PLN'));
});

it('a correction says which balance it is for, only when the server lists them', async () => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({ ...account, accessToken: 'token' }),
  );
  const api = new BusinessApi('', { get: async () => 'session', set: async () => {} }, fetcher);
  await api.restore();
  await api.adjustLoyaltyBalance('o', 'c', 5, 'Korekta', 'key-1', 'EUR');
  await api.adjustLoyaltyBalance('o', 'c', 5, 'Korekta', 'key-2');
  expect(fetcher.mock.calls.slice(-2).map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
    { points: 5, reason: 'Korekta', currency: 'EUR' },
    { points: 5, reason: 'Korekta' },
  ]);
});
