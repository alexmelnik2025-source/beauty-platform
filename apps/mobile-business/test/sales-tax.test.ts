import { describe, expect, it } from 'vitest';
import { ApiError, type AppointmentDetail, type CounterProduct } from '../src/api';
import { checkoutAmounts, readVisitDue, visitTax } from '../src/checkout';
import { cartLines, saleBody, STREET } from '../src/counterSale';
import { errorText } from '../src/errors';
import { newAppointmentBody } from '../src/newVisit';
import { paymentBody } from '../src/payment';
import { billTax, parseTaxPercent, taxOf } from '../src/salesTax';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { salesTaxWords } from '../src/screens/salesTaxWords';
import { taxLines } from '../src/screens/taxLines';

const rates = { servicePercent: 0, productPercent: 8.25 };
const visit = {
  priceGrosze: 5000,
  productsGrosze: 2400,
  salesTax: { ...rates, serviceTaxGrosze: 0, productTaxGrosze: 198 },
} as AppointmentDetail;

describe('sales tax in the salon app', () => {
  it('rounds half up like the server', () => {
    expect(taxOf(2400, 8.25)).toBe(198);
    expect(taxOf(2400, 8.875)).toBe(213);
    expect(taxOf(100, 0.5)).toBe(1);
    expect(taxOf(99, 0.5)).toBe(0);
    expect(taxOf(-500, 8)).toBe(0);
    expect(billTax(undefined, 5000, 2400)).toEqual({ serviceTax: 0, productTax: 0 });
  });

  it('takes the percents the server takes', () => {
    expect(['', '0', '8,25', '8.875', '20', ' 7 '].map(parseTaxPercent)).toEqual([
      0, 0, 8.25, 8.875, 20, 7,
    ]);
    for (const wrong of ['20.1', '8.8751', '-1', 'a', '8.', '100'])
      expect(parseTaxPercent(wrong), wrong).toBeUndefined();
  });

  it('is in the sum to pay and follows the products on the bill', () => {
    expect(readVisitDue(visit)).toBe(7598);
    expect(readVisitDue({ ...visit, productsGrosze: 4800 })).toBe(10196);
    expect(readVisitDue({ ...visit, voucherGrosze: 7598 })).toBe(0);
    expect(readVisitDue({ ...visit, salesTax: undefined })).toBe(7400);
  });

  it('keeps what was taken with the payment, whatever the percents say now', () => {
    const taken = { ...rates, serviceTaxGrosze: 1, productTaxGrosze: 2 };
    expect(visitTax({ ...visit, paidAt: '2027-01-02T10:00:00Z', salesTax: taken })).toBe(taken);
  });

  it('counts a discount first and leaves the tip without tax', () => {
    const both = { servicePercent: 10, productPercent: 8.25 };
    expect(checkoutAmounts(5000, 2400, '10', 0, 18, 0, true, both)).toMatchObject({
      tax: { serviceTax: 400, productTax: 198 },
      due: 6998,
      tip: 1152,
      total: 8150,
    });
    // Outside the USA nothing is added.
    expect(checkoutAmounts(5000, 2400, '10', 0, 18, 0, true)).toMatchObject({ due: 6400 });
  });

  it('gives back to the gift card what it has paid over a bill that became smaller', () => {
    const both = { servicePercent: 0, productPercent: 0 };
    expect(checkoutAmounts(5000, 0, '', 0, 700, 5500, true, both)).toMatchObject({
      due: 0,
      returned: 500,
      validDiscount: true,
    });
    expect(checkoutAmounts(5000, 0, '', 0, 0, 4000, true, both)).toMatchObject({
      due: 1000,
      returned: 0,
    });
    // Outside the USA a payment like this is refused as before.
    expect(checkoutAmounts(5000, 0, '', 0, 0, 5500)).toMatchObject({ validDiscount: false });
  });

  it('sends the sum of a visit written down as paid', () => {
    const input = {
      serviceId: 'cut',
      staffId: 'ann',
      start: '2026-12-31T22:45:00Z',
      client: { id: 'c1' },
      locale: 'en' as const,
      note: '',
    };
    const walkIn = { method: 'cash' as const, dueGrosze: 5500 };
    expect(newAppointmentBody({ ...input, walkIn: { ...walkIn, paid: true } })).toMatchObject({
      paid: true,
      dueGrosze: 5500,
    });
    for (const other of [{ ...walkIn, paid: false }, { paid: true }, null])
      expect(newAppointmentBody({ ...input, walkIn: other })).not.toHaveProperty('dueGrosze');
  });

  it('shows the message of the server to whoever sent no sum', () => {
    const refused = new ApiError(409, 'The amount now includes sales tax.', 'SALES_TAX_ADDED');
    expect(errorText(refused, DICTIONARIES.en)).toBe('The amount now includes sales tax.');
  });

  it('sends the sum with tax only for a sale in the USA that is paid now', () => {
    const product = { id: 'p', name: 'Clay', priceGrosze: 2400, available: 3 } as CounterProduct;
    const lines = cartLines({ p: 1 }, [product]);
    expect(saleBody(lines, STREET, 'card', null, true, 2598)).toMatchObject({ totalGrosze: 2598 });
    expect(saleBody(lines, STREET, 'card', null, true)).not.toHaveProperty('totalGrosze');
    expect(saleBody(lines, STREET, 'onBill', null, true, 2598)).not.toHaveProperty('totalGrosze');
    expect(paymentBody(1, true, 'cash', undefined, undefined, 7598)).toHaveProperty(
      'dueGrosze',
      7598,
    );
    expect(paymentBody(1, false, null, undefined, undefined, 7598)).not.toHaveProperty('dueGrosze');
  });

  it('has a line for each taxed part, in every language', () => {
    for (const locale of LOCALES) {
      const [line, ...more] = taxLines(visit.salesTax, locale);
      expect(more).toEqual([]);
      expect(line![0]).toMatch(/8[.,]25%/);
      expect(line![1]).toBe(198);
      expect(Object.values(salesTaxWords[locale]).every(Boolean)).toBe(true);
    }
    expect(taxLines(undefined, 'en')).toEqual([]);
  });
});
