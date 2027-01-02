import { describe, expect, it } from 'vitest';
import type { ClientAppointment } from '../src/api';
import { clientTaxWords, receiptLines, withTax } from '../src/clientTax';
import { LOCALES } from '../src/i18n';

const receipt: NonNullable<ClientAppointment['receipt']> = {
  items: [
    { name: 'Haircut', quantity: 1, amountGrosze: 5000 },
    { name: 'Hair powder', quantity: 2, amountGrosze: 2400 },
  ],
  discountGrosze: 0,
  bonusGrosze: 0,
  subtotalGrosze: 7400,
  servicePercent: 0,
  productPercent: 8.25,
  serviceTaxGrosze: 0,
  productTaxGrosze: 198,
  tipGrosze: 1332,
  totalGrosze: 8930,
  method: 'card',
};

describe('sales tax for a client', () => {
  it('says "plus tax" only where the salon adds it', () => {
    expect(withTax('$50.00', true, 'en')).toBe('$50.00 plus tax');
    for (const no of [false, undefined]) expect(withTax('50 zł', no, 'pl')).toBe('50 zł');
    expect(withTax('', true, 'en')).toBe('');
  });

  it('shows the paid visit from the services to the total, without empty lines', () => {
    expect(receiptLines(receipt, 'en')).toEqual({
      title: 'Payment',
      items: [
        ['Haircut', 5000],
        ['Hair powder × 2', 2400],
      ],
      lines: [
        ['Subtotal', 7400],
        ['Sales tax on products 8.25%', 198],
        ['Tip', 1332],
      ],
      total: ['Total', 8930],
      paid: 'Paid by card',
    });
  });

  it('takes discounts and bonuses off and knows every way to pay', () => {
    const less = { ...receipt, discountGrosze: 500, bonusGrosze: 300, method: 'cash' };
    const shown = receiptLines(less, 'en');
    expect(shown.lines.slice(0, 2)).toEqual([
      ['Discount', -500],
      ['Bonuses', -300],
    ]);
    expect(shown.paid).toBe('Paid in cash');
    for (const method of ['mixed', 'voucher', 'other', null])
      expect(receiptLines({ ...receipt, method }, 'en').paid).toBe('Paid');
  });

  it('has its words in every language', () => {
    for (const locale of LOCALES) {
      const words = clientTaxWords[locale];
      expect(Object.values(words).every(Boolean), locale).toBe(true);
      expect(receiptLines(receipt, locale).lines[1]![0], locale).toMatch(/8[.,]25%/);
    }
  });
});
