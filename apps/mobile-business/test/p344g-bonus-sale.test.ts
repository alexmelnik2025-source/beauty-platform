import { describe, expect, it } from 'vitest';
import { ApiError, type CounterProduct } from '../src/api';
import { bonusGives, bonusRows, bonusToSave, EMPTY_BONUS } from '../src/bonusRules';
import {
  cartLines,
  changeCount,
  saleBody,
  saleProblem,
  STREET,
  submission,
} from '../src/counterSale';
import { referralDraft, referralTerms } from '../src/referral';

describe('bonus rules for returning clients', () => {
  const double = { ...EMPTY_BONUS, name: 'Return', withinDays: '1' };

  it.each([
    { multiplier: ' ', extraPoints: ' ', withinDays: '1', problem: 'nothing' },
    { multiplier: '2', extraPoints: '', withinDays: '0', problem: 'within' },
    { multiplier: '2', extraPoints: '0.5', withinDays: '1', problem: 'extra' },
  ])(
    'rejects an incomplete second rule ($problem) without saving the first alone',
    ({ problem, ...fields }) => {
      expect(bonusToSave([double, { ...double, name: 'Next', ...fields }])).toEqual({
        ok: false,
        problem,
        row: 1,
      });
    },
  );

  it('keeps a single double bonus when reopening repeated staff and weekday selections', () => {
    const staff = { id: 's1', displayName: 'Ada' };
    const rows = bonusRows({
      rules: [
        {
          id: 'r1',
          name: 'Return',
          staff: [staff, staff],
          weekdays: [7, 1, 7],
          multiplier: 2,
          extraPoints: 0,
          withinDays: 1,
        },
      ],
    });
    const result = bonusToSave(rows);
    expect(result).toEqual({
      ok: true,
      save: {
        rules: [
          {
            name: 'Return',
            staffIds: ['s1'],
            weekdays: [1, 7],
            multiplier: 2,
            extraPoints: 0,
            withinDays: 1,
          },
        ],
      },
    });
    if (!result.ok) throw new Error(result.problem);
    expect(result.save.rules.map(bonusGives)).toEqual(['×2']);
    expect(bonusToSave(rows)).toEqual(result);
  });
});

describe('referral settings', () => {
  it('requires both zero terms to be corrected before enabling referrals', () => {
    const draft = referralDraft({ enabled: false, friendPercent: 0, rewardGrosze: 0 });
    const enabled = { ...draft, enabled: true };
    expect(referralTerms(enabled)).toEqual({ problem: 'badPercent' });
    expect(referralTerms({ ...enabled, percent: 15 })).toEqual({ problem: 'badReward' });
  });

  it.each([
    { friendPercent: 1, rewardGrosze: 1 },
    { friendPercent: 100, rewardGrosze: 10_000_000 },
    { friendPercent: 17, rewardGrosze: 2001 },
  ])('preserves $rewardGrosze grosze across disabling and re-enabling', (amounts) => {
    const disabled = referralTerms({
      ...referralDraft({ enabled: true, ...amounts }),
      enabled: false,
    });
    expect(disabled).toEqual({ terms: { enabled: false, ...amounts } });
    if ('problem' in disabled) throw new Error(disabled.problem);
    expect(referralTerms({ ...referralDraft(disabled.terms), enabled: true })).toEqual({
      terms: { enabled: true, ...amounts },
    });
  });
});

describe('walk-in sales', () => {
  const oil: CounterProduct = {
    id: 'oil',
    name: 'Oil',
    priceGrosze: 1205,
    available: 2,
    barcode: null,
    catalogProductId: null,
  };

  it('submits one BLIK line for two scans without attaching a customer or visit', () => {
    const cart = changeCount(changeCount({}, oil, 1), oil, 1);
    const lines = cartLines(cart, [oil]);
    expect(saleBody(lines, STREET, 'blik', 'staff', true)).toStrictEqual({
      items: [{ productId: 'oil', quantity: 2, unitPriceGrosze: 1205, available: 2 }],
      paymentMethod: 'blik',
      saleStaffId: 'staff',
    });
  });

  it('keeps the submitted price and stock after a timeout even when the catalog changes', () => {
    const product = { ...oil };
    const request = submission(
      saleBody(cartLines({ oil: 1 }, [product]), STREET, 'cash', 'staff', false),
    );
    expect(saleProblem(new ApiError(408, 'Request timeout'))).toBe('unconfirmed');
    product.available = 1;
    product.priceGrosze = 1500;
    expect(request.body).toStrictEqual({
      items: [{ productId: 'oil', quantity: 1, unitPriceGrosze: 1205, available: 2 }],
      paymentMethod: 'cash',
    });
    expect(saleProblem(new ApiError(409, 'Sold out', 'OUT_OF_STOCK'))).toBe('changed');
  });
});
