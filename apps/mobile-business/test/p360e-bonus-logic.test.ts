import { expect, it } from 'vitest';
import type { LoyaltyAccount, LoyaltyTransaction } from '../src/api';
import { checkAdjustment, parseAdjustment } from '../src/clientBonus';
import { earnRows, earnServices, earnSummary, earnToSave } from '../src/earnRules';
import { EMPTY_REWARD_FULL, rewardToSave } from '../src/rewardEdit';
import { tierRows, tiersToSave } from '../src/tiers';

it('requires a new matching operation even when the balance reaches zero', () => {
  const before = { ids: ['old'], balance: 100_000, points: -100_000, reason: 'Correction' };
  const customer = { id: 'client', name: 'Alex' };
  const debit: LoyaltyTransaction = {
    id: 'new',
    customer,
    type: 'adjust',
    points: -100_000,
    note: 'Correction',
    balanceAfter: 0,
    createdAt: '2026-01-02T12:00:00Z',
    appointmentId: null,
    reversesId: null,
    expiresAt: null,
    actorUserId: null,
  };
  const old = { ...debit, id: 'old', balanceAfter: 100_000, createdAt: '2026-01-01T12:00:00Z' };
  const account: LoyaltyAccount = {
    customer,
    mode: 'points',
    tier: null,
    balance: 0,
    lifetimeEarned: 200_000,
    coupons: [],
    transactions: [debit, old],
  };
  expect(checkAdjustment(before, account)).toBe('applied');
  for (const other of [
    { ...debit, note: 'Refund' },
    { ...debit, type: 'redeem' as const },
  ]) {
    expect(checkAdjustment(before, { ...account, transactions: [other, old] })).toBe('unknown');
  }
});

it.each(['− 100\u202f000,01', '+ 100\u00a0000.01'])(
  'rejects a grouped adjustment one grosz over the limit: %s',
  (value) => {
    expect(parseAdjustment(value, 'Correction')).toEqual({ ok: false, problem: 'points' });
  },
);

it('keeps the summary and replacement local when two salons override the same service', () => {
  const service = { id: 'cut', name: 'Cut' };
  const rule = { serviceId: 'cut', serviceName: 'Old name', locationId: 'north', points: 0 };
  const program = { earnRules: [rule, { ...rule, locationId: 'south', points: 50 }] };
  for (const [location, points] of [
    ['north', 0],
    ['south', 50],
  ] as const) {
    const services = earnServices(program, location, [service]);
    expect(earnSummary(program, location, services)).toEqual([{ name: 'Cut', points }]);
    expect(earnToSave(earnRows(program, location), services)).toEqual({
      ok: true,
      save: { rules: [{ serviceId: 'cut', points }] },
    });
  }
});

it.each(['5e1', '0x32', '5 0'])('rejects %s without saving a partial set of overrides', (value) => {
  expect(earnToSave({ cut: '0', wash: value }, [{ id: 'wash', name: 'Wash' }])).toEqual({
    ok: false,
    service: 'Wash',
  });
});

it('preserves an unfamiliar custom tier one grosz above another after editing', () => {
  const rows = tierRows({
    basis: 'spend',
    periodDays: 365,
    tiers: [
      { id: 'gold', name: 'Gold', threshold: 50000, discountPercent: 5 },
      { id: 'external', name: 'Founders Circle', threshold: 50001, discountPercent: 7 },
    ],
  });
  rows[0]!.discountPercent = '6';
  expect(tiersToSave('spend', '365', rows)).toEqual({
    ok: true,
    save: {
      basis: 'spend',
      periodDays: 365,
      tiers: [
        { name: 'Gold', threshold: 50000, discountPercent: 6 },
        { name: 'Founders Circle', threshold: 50001, discountPercent: 7 },
      ],
    },
  });
});

it('flags an unknown discount on the second tier instead of clearing it', () => {
  const rows = tierRows({
    basis: 'visits',
    periodDays: 90,
    tiers: [
      { id: 'base', name: 'Base', threshold: 0, discountPercent: 0 },
      { id: 'external', name: 'Guest', threshold: 3, discountPercent: NaN },
    ],
  });
  expect(tiersToSave('visits', '90', rows)).toEqual({ ok: false, problem: 'discount', row: 1 });
});

it('requires a free service even when the coupon already restricts eligible services', () => {
  const form = {
    ...EMPTY_REWARD_FULL,
    name: 'Gift',
    kind: 'free_service' as const,
    cost: '100000',
    serviceIds: ['wash'],
    percent: '25%',
  };
  expect(rewardToSave(form)).toEqual({ ok: false, problem: 'service' });
  expect(rewardToSave({ ...form, serviceId: 'cut' })).toMatchObject({
    ok: true,
    reward: { freeServiceId: 'cut', discountPercent: null, serviceIds: ['wash'] },
  });
});

it.each(['3 0', '30.0', '3e1'])('rejects malformed coupon validity %s', (validityDays) => {
  expect(
    rewardToSave({ ...EMPTY_REWARD_FULL, name: 'Gift', cost: '1', percent: '25', validityDays }),
  ).toEqual({
    ok: false,
    problem: 'validity',
  });
});
