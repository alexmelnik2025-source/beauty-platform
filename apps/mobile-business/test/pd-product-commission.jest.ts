import { expect, it } from '@jest/globals';
import { commissionChanges } from '../src/commissions';
import { productCommissionLabel } from '../src/daySummary';
import { pl } from '../src/locales/pl';

const rates = { commissionPercent: 40, productCommissionPercent: 10 };
it('sends only changed rates, with the server defaults for cleared fields', () => {
  expect(
    commissionChanges(rates, { commissionPercent: '40,0', productCommissionPercent: '0,1' }),
  ).toEqual({ change: { productCommissionPercent: 0.1 } });
  expect(commissionChanges(rates, { commissionPercent: '100' })).toEqual({
    change: { commissionPercent: 100 },
  });
  expect(commissionChanges(rates, { commissionPercent: '', productCommissionPercent: '' })).toEqual(
    { change: { commissionPercent: null, productCommissionPercent: 0 } },
  );
  expect(commissionChanges(rates, { productCommissionPercent: '10' })).toEqual({ change: {} });
});
it.each(['-0,1', '100,1', '0,01', 'abc'])(
  'rejects %s at the edited field before saving either rate',
  (value) => {
    expect(
      commissionChanges(rates, { commissionPercent: '0', productCommissionPercent: value }),
    ).toEqual({ invalid: 'productCommissionPercent' });
    expect(commissionChanges(rates, { commissionPercent: value })).toEqual({
      invalid: 'commissionPercent',
    });
  },
);
it('shows a localized product commission only for a positive rate', () => {
  expect(productCommissionLabel(0, 'pl', pl)).toBeNull();
  expect(productCommissionLabel(10.5, 'pl', pl)).toBe('Prowizja od produktów 10,5%');
});
