import { describe, expect, it } from 'vitest';
import { ApiError, type CounterProduct } from '../src/api';
import {
  boughtBefore,
  cartLines,
  cartTotal,
  changeCount,
  foundBuyer,
  keepChoice,
  mayAdd,
  saleBody,
  saleProblem,
  STREET,
  submission,
  visitBuyer,
  type Cart,
} from '../src/counterSale';
import { counterSaleWords } from '../src/screens/counterSaleWords';

const product = (id: string, priceGrosze: number, available: number | null): CounterProduct => ({
  id,
  name: id,
  priceGrosze,
  available,
  barcode: null,
  catalogProductId: null,
});
const paste = product('paste', 12000, 2);
const shampoo = product('shampoo', 9000, null);
const visit = {
  appointmentId: 'visit',
  customerId: 'adam',
  name: 'Adam',
  start: '2026-11-20T13:00:00.000Z',
  serviceName: 'Strzyżenie',
  staffName: 'Ola',
  onBill: true,
};

describe('what is chosen', () => {
  it('never goes above the counted stock, and does without a stock that is not counted', () => {
    let cart: Cart = {};
    for (let i = 0; i < 5; i++) cart = changeCount(changeCount(cart, paste, 1), shampoo, 1);
    expect(cart).toEqual({ paste: 2, shampoo: 5 });
    expect(mayAdd(cart, paste)).toBe(false);
    expect(mayAdd(cart, shampoo)).toBe(true);
    expect(mayAdd({}, product('none', 100, 0))).toBe(false);
    expect(mayAdd({ shampoo: 99 }, shampoo)).toBe(false);
    expect(cartTotal(cartLines(cart, [paste, shampoo]))).toEqual({
      pieces: 7,
      amountGrosze: 2 * 12000 + 5 * 9000,
    });
  });
  it('drops a product at zero pieces', () => {
    expect(changeCount({ paste: 1 }, paste, -1)).toEqual({});
  });
  it('keeps the choice after the products were read again, within the new stock', () => {
    const fresh = [product('paste', 12500, 1), product('gone', 100, 0)];
    const cart = keepChoice({ paste: 2, gone: 1, shampoo: 1 }, fresh);
    expect(cart).toEqual({ paste: 1 });
    expect(cartTotal(cartLines(cart, fresh)).amountGrosze).toBe(12500);
  });
});

describe('the request', () => {
  const lines = cartLines({ paste: 2 }, [paste]);
  it('carries what was shown, so the server can refuse a changed price or stock', () => {
    expect(saleBody(lines, STREET, 'card', null, true)).toEqual({
      items: [{ productId: 'paste', quantity: 2, unitPriceGrosze: 12000, available: 2 }],
      paymentMethod: 'card',
      saleStaffId: null,
    });
  });
  it('never names a seller for a specialist', () => {
    expect(saleBody(lines, STREET, 'cash', null, false)).not.toHaveProperty('saleStaffId');
  });
  it('puts the products on the open bill of a visit without a payment or a seller', () => {
    const body = saleBody(lines, visitBuyer(visit), 'onBill', 'ola', true);
    expect(body).toMatchObject({ paymentMethod: null, appointmentId: 'visit' });
    expect(body).not.toHaveProperty('saleStaffId');
  });
  it('takes a found client who is here today as the client of the visit', () => {
    expect(foundBuyer({ id: 'adam', name: 'Adam' }, [visit])).toMatchObject({ kind: 'visit' });
    const other = foundBuyer({ id: 'ewa', name: 'Ewa' }, [visit]);
    expect(saleBody(lines, other, 'blik', null, false)).toMatchObject({ customerId: 'ewa' });
  });
  it('has a key of its own', () => {
    const body = saleBody(lines, STREET, 'cash', null, false);
    expect(submission(body).key).not.toBe(submission(body).key);
  });
});

describe('what a failed sale means', () => {
  const refused = (status: number, code: string) => saleProblem(new ApiError(status, code, code));
  it('repeats only without a clear refusal', () => {
    expect(saleProblem(new TypeError('Network request failed'))).toBe('unconfirmed');
    expect(refused(502, 'UNKNOWN')).toBe('unconfirmed');
    expect(refused(409, 'PRICE_CHANGED')).toBe('changed');
    expect(refused(409, 'STOCK_CHANGED')).toBe('changed');
    expect(refused(404, 'NOT_FOUND')).toBe('changed');
    expect(refused(409, 'VISIT_ALREADY_PAID')).toBe('visitPaid');
    expect(refused(403, 'FORBIDDEN')).toBe('other');
  });
});

it('shows what was bought before this visit, not at it', () => {
  const row = { quantity: 1, totalGrosze: 100, currency: 'PLN' };
  const purchases = [
    { ...row, name: 'Now', appointmentId: 'visit', start: '2026-11-20T13:00:00.000Z' },
    { ...row, name: 'Pasta', quantity: 2, appointmentId: null, start: '2026-11-12T23:30:00.000Z' },
    { ...row, name: 'Szampon', appointmentId: 'old', start: '2025-10-03T10:00:00.000Z' },
  ];
  const products = { purchases } as unknown as Parameters<typeof boughtBefore>[0];
  const now = new Date('2026-11-20T14:00:00Z');
  expect(boughtBefore(products, 'visit', 'Europe/Warsaw', 'ru', now)).toEqual([
    { name: 'Pasta × 2', date: '13 ноября' },
    { name: 'Szampon', date: expect.stringContaining('2025') },
  ]);
});

it('has every text in every language', () => {
  for (const words of Object.values(counterSaleWords)) {
    expect(Object.keys(words)).toEqual(Object.keys(counterSaleWords.pl));
    for (const text of Object.values(words)) expect(text.trim()).not.toBe('');
  }
});
