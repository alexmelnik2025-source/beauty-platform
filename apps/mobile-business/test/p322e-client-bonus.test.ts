import { expect, it } from 'vitest';
import { ApiError, type LoyaltyAccount, type LoyaltyReward } from '../src/api';
import {
  bonusErrorText,
  cancellableCoupons,
  checkAdjustment,
  parseAdjustment,
  rewardChoices,
  showBonusCard,
} from '../src/clientBonus';
import { DICTIONARIES } from '../src/i18n';
import { loyaltyCount } from '../src/loyaltyWords';

const reward = { id: 'r', name: 'Gift', cost: 5, sortOrder: 0, archivedAt: null } as LoyaltyReward;
it('requires the full cost and an identifiable reward', () => {
  for (const balance of [0, 4, 5])
    expect(rewardChoices({ balance }, [reward])[0]?.enough).toBe(balance === 5);
  expect(
    rewardChoices({ balance: 5 }, [
      { ...reward, id: ' ' },
      { ...reward, name: ' ' },
    ]),
  ).toEqual([]);
});
it('rejects signed decimal zero and explains a server refusal in each locale', () => {
  for (const zero of ['−0,00', '+0.0', '0'])
    expect(parseAdjustment(zero, 'Bonus')).toEqual({ ok: false, problem: 'points' });
  for (const t of Object.values(DICTIONARIES))
    expect(bonusErrorText(new ApiError(409, '', 'LOYALTY_NOT_ENOUGH'), t)).toBe(
      t.clients.bonus.notEnough,
    );
});
const before = { ids: ['a', 'b'], balance: 0.29, points: -0.29, reason: 'Bonus' };
const change = { id: 'c', type: 'adjust', points: -0.29, note: 'Bonus' };
const check = (data: unknown) => checkAdjustment(before, data as LoyaltyAccount);
it('distinguishes a confirmed deduction to zero from an unchanged account', () => {
  expect(check({ balance: 0, transactions: [change] })).toBe('applied');
  expect(check({ balance: 0.29, transactions: [{ id: 'b' }, { id: 'a' }] })).toBe('unchanged');
});
it.each([
  null,
  {},
  { transactions: [change] },
  { balance: 0.29, transactions: [{ id: 'a' }, { id: 'a' }] },
  { balance: 0, transactions: [change, { ...change, id: 'd' }] },
])('keeps an ambiguous adjustment pending for %j', (data) => {
  expect(check(data)).toBe('unknown');
});
it('handles missing lists on a disabled account', () => {
  const partial = {} as LoyaltyAccount;
  expect(showBonusCard(partial, false)).toBe(false);
  expect(cancellableCoupons(partial)).toEqual([]);
});
it('only offers cancellation for usable coupons, before expiry', () => {
  const coupon = {
    id: 'ok',
    code: 'K1',
    name: 'Gift',
    status: 'active',
    version: 1,
    expiresAt: null,
  };
  const now = new Date('2026-12-29T00:00:00Z');
  expect(
    cancellableCoupons(
      {
        coupons: [
          null,
          { ...coupon, version: undefined },
          { ...coupon, expiresAt: now.toISOString() },
          coupon,
        ],
      } as unknown as LoyaltyAccount,
      now,
    ),
  ).toEqual([coupon]);
});
it.each([
  ['pl', 'wybrana', 'wybrany', 'wybrane', 'wybranych'],
  ['en', 'selected', 'selected', 'selected', 'selected'],
  ['uk', 'вибрана', 'вибраний', 'вибрані', 'вибраних'],
  ['ru', 'выбрана', 'выбран', 'выбраны', 'выбрано'],
] as const)(
  'uses the selection forms for services and products in %s',
  (locale, service, product, few, many) => {
    for (const n of [0, 1, 2, 5, 11, 12, 13, 14, 22]) {
      const plural = n === 2 || n === 22 ? few : many;
      expect(loyaltyCount(locale, 'selected', n)).toBe(n + ' ' + (n === 1 ? service : plural));
      expect(loyaltyCount(locale, 'products', n)).toBe(n + ' ' + (n === 1 ? product : plural));
    }
  },
);

it('does not open a card whose recent history cannot be rendered', () => {
  for (const entry of [null, { id: 'a', createdAt: 'invalid' }]) {
    const account = { balance: 1, lifetimeEarned: 1, coupons: [], transactions: [entry] };
    expect(showBonusCard(account as unknown as LoyaltyAccount, true)).toBe(false);
  }
});
